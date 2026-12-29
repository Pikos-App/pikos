import CloudKit
import os

/// What the CloudKit transport does with each thing Apple's sync engine hands it, kept apart from
/// the engine so it runs in tests without an iCloud account.
public actor SyncCoordinator {
    private let store: ReplicaStore
    public nonisolated let zone: CKRecordZone.ID
    private static let log = Logger(subsystem: "app.pikos", category: "sync")

    /// Each pending record's name, by the name CloudKit stores it under.
    private var names: [String: String] = [:]
    /// Records built and not yet confirmed, by store name.
    private var inFlight: [String: OutgoingRecord] = [:]
    /// The server's last copy of each record in `zone`, by store name. Building on it keeps the
    /// server's change tag, so the next save isn't refused as stale. Apple's engine fetches every
    /// zone in the account, so records also arrive from a zone another device made before the two
    /// saw each other. Those are merged like any other, but neither their copy nor their metadata
    /// is kept: a save built on one lands in that zone, and the engine's pending save in this one
    /// never clears. A copy is kept only once its change is in the workspace: a save built on one
    /// that isn't would overwrite it, where a save built on the older copy is refused and merged.
    private var serverCopies: [String: CKRecord] = [:]
    /// Records iCloud no longer has, by store name. The metadata the workspace saved for one names
    /// the gone copy, and a save built on it is refused every time, so it isn't built on again.
    private var goneFromServer: Set<String> = []
    /// Records from iCloud that failed to apply, each with the failure that last left it here.
    /// Apple's engine has moved past them and won't hand them back, so they're fetched again by id.
    /// No state is saved until they apply: a relaunch before then starts from the last state saved
    /// before them.
    private var unapplied: [CKRecord.ID: Int] = [:]
    private var applyFailures = 0
    /// Why the last apply failed, for the status line while `unapplied` holds anything.
    private var applyFailure: SyncStatus?
    /// Set when iCloud changed under this device in a way only the person settles: another Apple ID
    /// signed in, or the workspace's zone was deleted. From then on nothing is sent or applied, no
    /// state is saved, and the status line keeps saying so. Kept in the workspace too, so a relaunch
    /// before the person chooses doesn't start sync again. Their choice starts sync over with a new
    /// coordinator.
    public private(set) var paused: SyncStatus?
    /// The pauses kept in the workspace, by the name stored there.
    static let holds: [String: SyncStatus] = [
        "accountChanged": .accountChanged,
        "zoneDeleted": .zoneDeleted,
        "encryptionReset": .encryptionReset,
    ]
    /// Records iCloud refused for good or that couldn't be built, by store name. They aren't queued
    /// again for the rest of this launch, so an edit or update that fixes one goes at the next.
    private var refusedForGood: Set<String> = []
    /// Why each of `refusedForGood` was refused, so the status line can say.
    private var refusedCauses: [String: UnsentCause] = [:]
    /// Set when a save was refused because the account's iCloud storage is full, and cleared by
    /// the next save that goes through. Meanwhile only a fetch queues records again, so a full
    /// account is tried every few minutes rather than after every send.
    private var storageFull = false
    /// Set when iCloud has no account to sync with, signed out or still being set up, and cleared by
    /// a sign-in or the next record that goes either way. Apple's engine reports a send or fetch
    /// ended even when the account stopped it, so without this the line would say up to date.
    private var accountTrouble: SyncStatus?
    /// Set when iCloud refused to save the workspace's zone, so nothing can be sent, and cleared by
    /// the next zone or record saved.
    private var zoneTrouble: SyncStatus?
    /// Set when the workspace's zone couldn't be fetched, and cleared by the next fetch to start.
    /// Apple's engine reports that fetch ended all the same.
    private var fetchTrouble: SyncStatus?
    /// Set when this device had no room to get a record ready, and cleared by the next one built.
    private var deviceFull = false
    /// Records whose last send failed, by store name. A record that keeps failing is left to Apple's
    /// engine, which backs off, rather than sent again at every check for local changes.
    private var failing: Set<String> = []

    /// Save failures that sending the same record again can fix, as in Apple's sync-engine sample,
    /// plus a record held back only because another in its batch failed. Every other code is
    /// refused for good: listing the permanent ones instead let a code nobody named, such as a
    /// field the deployed schema rejects, resend every few seconds until the app quit.
    static let transientFailures: Set<CKError.Code> = [
        .networkFailure, .networkUnavailable, .zoneBusy, .serviceUnavailable, .requestRateLimited,
        .notAuthenticated, .accountTemporarilyUnavailable, .operationCancelled, .batchRequestFailed,
        .serverResponseLost,
    ]

    static let upkeepEvery: TimeInterval = 24 * 60 * 60
    private var lastUpkeep: Date?
    private var hasFetchedSinceUpkeep = false

    private var savesState: Bool { unapplied.isEmpty && paused == nil }

    public init(store: ReplicaStore, zone: CKRecordZone.ID) {
        self.store = store
        self.zone = zone
    }

    /// The records waiting to send, as CloudKit ids for the engine's pending list.
    public func pending(limit: Int = 1_000, retryingFull: Bool = false) async throws -> [CKRecord.ID] {
        let isHeldBack = paused != nil || (storageFull && !retryingFull)
        guard !isHeldBack else { return [] }

        let addresses = try await store.pendingRecords(limit: limit)
            .filter { !refusedForGood.contains($0.storeName) }
        for address in addresses {
            names[address.storeName] = address.name
        }
        return addresses.map { CKRecord.ID(recordName: $0.storeName, zoneID: zone) }
    }

    /// Whether any of `ids` is worth a send now: one that hasn't failed since it last went, or any at
    /// all when a full iCloud is being tried again, since every one of those has failed.
    public func hasNewChanges(_ ids: [CKRecord.ID], retryingFull: Bool = false) -> Bool {
        let isTryingForRoom = retryingFull && storageFull
        if isTryingForRoom { return !ids.isEmpty }

        return ids.contains { !failing.contains($0.recordName) }
    }

    /// Whether a record is in the zone this device syncs in. The private database's zones all
    /// belong to the one user, so the zone's name alone tells them apart.
    private func isInZone(_ id: CKRecord.ID) -> Bool {
        id.zoneID.zoneName == zone.zoneName
    }

    /// The record to send for a pending id, built now from the live row, or nil when it no longer
    /// needs sending. It carries the id asked for, or the engine's pending save never clears, so
    /// an id in another zone gets nil.
    public func record(for id: CKRecord.ID) async throws -> CKRecord? {
        let canSend = paused == nil && isInZone(id) && !refusedForGood.contains(id.recordName)
        guard canSend, let name = names[id.recordName] else { return nil }

        let built: OutgoingRecord?
        do {
            built = try await store.buildRecords(names: [name]).first
            deviceFull = false
        } catch let error as DeviceFull {
            deviceFull = true
            throw error
        } catch {
            refusedForGood.insert(id.recordName)
            refusedCauses[id.recordName] = .unbuildable
            throw error
        }
        guard let outgoing = built else { return nil }

        inFlight[outgoing.storeName] = outgoing
        let isGone = goneFromServer.contains(outgoing.storeName)
        let saved = isGone ? nil : outgoing.systemFields.flatMap(RecordCodec.record(fromSystemFields:))
        if let copy = serverCopies[outgoing.storeName] ?? saved, isInZone(copy.recordID) {
            RecordCodec.fill(copy, with: outgoing.record)
            return copy
        }

        return RecordCodec.encode(outgoing, zone: zone)
    }

    /// CloudKit stored these. Returns the ids edited here since they were built, to queue again.
    public func saved(_ records: [CKRecord]) async throws -> [CKRecord.ID] {
        var sent: [(name: String, builtAt: String)] = []
        var metadata: [(name: String, data: Data)] = []
        if !records.isEmpty {
            storageFull = false
            accountTrouble = nil
            zoneTrouble = nil
        }

        for record in records {
            let storeName = record.recordID.recordName
            serverCopies[storeName] = record
            failing.remove(storeName)
            if let outgoing = inFlight.removeValue(forKey: storeName) {
                sent.append((outgoing.record.name, outgoing.builtAt))
                metadata.append((outgoing.record.name, RecordCodec.systemFields(of: record)))
            }
        }
        try await store.saveSystemFields(metadata)
        let stillPending = Set(try await store.recordsSent(sent))
        return records
            .filter { record in names[record.recordID.recordName].map(stillPending.contains) ?? false }
            .map(\.recordID)
    }

    /// The server holds a newer copy than the one this device sent. It's merged in like a fetch,
    /// and the record goes again built on the server's copy.
    public func refused(over server: CKRecord) async throws -> CKRecord.ID {
        let storeName = server.recordID.recordName
        inFlight[storeName] = nil
        if let record = RecordCodec.decode(server) {
            names[storeName] = record.name
            do {
                try await apply([record], from: [server.recordID])
            } catch {
                failing.insert(storeName)
                throw error
            }
        }
        unapplied[server.recordID] = nil
        serverCopies[storeName] = server
        failing.remove(storeName)
        return server.recordID
    }

    /// A save failed for a reason the transport doesn't handle itself. Returns whether to queue the
    /// record again now.
    public func failed(_ id: CKRecord.ID, code: CKError.Code) -> Bool {
        inFlight[id.recordName] = nil
        failing.insert(id.recordName)
        let name = id.recordName
        let type = RecordCodec.recordType(of: name)
        if code == .quotaExceeded {
            Self.log.error("send of \(name, privacy: .public) (\(type, privacy: .public)) failed: quotaExceeded, waits for room")
            storageFull = true
            return false
        }

        let isAccountTrouble = code == .notAuthenticated || code == .accountTemporarilyUnavailable
        if isAccountTrouble {
            accountTrouble = SyncFailure.status(for: CKError(code))
        }

        let isTransient = Self.transientFailures.contains(code)
        let outcome = isTransient ? "transient, sent again" : "refused for good"
        Self.log.error(
            "send of \(name, privacy: .public) (\(type, privacy: .public)) failed: \(SyncFailure.name(code), privacy: .public), \(outcome, privacy: .public)"
        )
        if !isTransient {
            refusedForGood.insert(name)
            refusedCauses[name] = .refused(code)
        }

        return isTransient
    }

    /// What the status line says once a send or fetch finishes.
    public var settled: SyncStatus {
        if let accountTrouble { return accountTrouble }
        if storageFull { return .storageFull }
        if let zoneTrouble { return zoneTrouble }
        if deviceFull { return .deviceFull }
        if let fetchTrouble { return fetchTrouble }
        if let applyFailure, !unapplied.isEmpty { return applyFailure }
        guard !refusedForGood.isEmpty else { return .upToDate }

        return .unsent(refusedForGood.count, cause: topUnsentCause)
    }

    /// The cause most refused records share. A tie goes to the lowest code, so the line doesn't
    /// change between two reads of the same state.
    private var topUnsentCause: UnsentCause? {
        let causes = refusedForGood.compactMap { refusedCauses[$0] }
        let counts = Dictionary(grouping: causes, by: { $0 }).mapValues(\.count)
        func order(_ cause: UnsentCause) -> Int {
            if case .refused(let code) = cause { return code.rawValue }
            return Int.max
        }

        return counts.max { ($0.value, order($1.key)) < ($1.value, order($0.key)) }?.key
    }

    /// A send that failed as a whole, such as offline. Records it built may still be confirmed by a
    /// send already under way, so they stay in flight.
    public func sendFailed(_ ids: [CKRecord.ID]) {
        failing.formUnion(ids.map(\.recordName))
    }

    /// The server no longer has a record this device built on: the next send starts fresh.
    public func forgetServerCopy(_ id: CKRecord.ID) {
        serverCopies[id.recordName] = nil
        inFlight[id.recordName] = nil
        goneFromServer.insert(id.recordName)
    }

    /// `deleted` are records iCloud says are gone. They wait in `unapplied` until the workspace has
    /// taken them, so a failure on either half has them asked for again.
    public func fetched(_ records: [CKRecord], deleted: [CKRecord.ID] = []) async throws {
        guard paused == nil else { return }

        let hasArrivals = !records.isEmpty || !deleted.isEmpty
        if hasArrivals {
            accountTrouble = nil
        }

        let gone = deleted.filter(isInZone)
        for id in gone {
            unapplied[id] = applyFailures
        }

        try await take(records)
        for record in records {
            unapplied[record.recordID] = nil
        }

        try await requeue(gone)
        for id in gone {
            unapplied[id] = nil
        }
    }

    private func requeue(_ gone: [CKRecord.ID]) async throws {
        guard !gone.isEmpty else { return }

        do {
            try await store.requeueDeleted(gone.map(\.recordName))
        } catch {
            keepUnapplied(gone, after: error)
            throw error
        }
        for id in gone {
            forgetServerCopy(id)
        }
    }

    /// What came back for records asked for by id: `gone` are those iCloud no longer has.
    public struct Refetched: Sendable {
        public var records: [CKRecord] = []
        public var gone: [CKRecord.ID] = []
    }

    public var hasUnapplied: Bool { !unapplied.isEmpty }

    /// CloudKit refuses a request for more than 400 records.
    static let refetchLimit = 200

    /// Fetches the records that failed to apply again and applies them. One that `fetch` doesn't
    /// account for waits for the next try.
    public func retryUnapplied(
        fetch: @Sendable ([CKRecord.ID]) async throws -> Refetched
    ) async throws {
        let waiting = unapplied
        let ids = Array(waiting.keys)
        guard !ids.isEmpty else { return }

        for start in stride(from: 0, to: ids.count, by: Self.refetchLimit) {
            let asked = Array(ids[start..<min(start + Self.refetchLimit, ids.count)])
            let refetched = try await fetch(asked)
            guard paused == nil else { return }

            try await take(refetched.records)
            try await requeue(refetched.gone.filter(isInZone))
            // A newer change to the same record can fail while this one is fetched, and still waits.
            for id in refetched.records.map(\.recordID) + refetched.gone where unapplied[id] == waiting[id] {
                unapplied[id] = nil
                failing.remove(id.recordName)
            }
        }
        try await fetchFinished()
    }

    /// Asks for the images pages here show that this device lacks. One that `fetch` doesn't account
    /// for is asked for again after the next fetch. Waits for a fetch that applied in full, since
    /// one still arriving would be downloaded twice.
    public func fetchMissingImages(
        fetch: @Sendable ([CKRecord.ID]) async throws -> Refetched
    ) async throws {
        guard savesState else { return }

        let missing = try await store.missingImages()
        for start in stride(from: 0, to: missing.count, by: Self.refetchLimit) {
            let asked = missing[start..<min(start + Self.refetchLimit, missing.count)]
            let refetched = try await fetch(asked.map { CKRecord.ID(recordName: $0.storeName, zoneID: zone) })
            guard paused == nil else { return }

            try await fetched(refetched.records)
            let answered = Set((refetched.records.map(\.recordID) + refetched.gone).map(\.recordName))
            try await store.imagesAsked(asked.filter { answered.contains($0.storeName) }.map(\.name))
            Self.log.info("asked for \(asked.count) missing images, \(refetched.records.count) came")
        }
    }

    private func take(_ records: [CKRecord]) async throws {
        var decoded: [SyncRecord] = []
        var decodedIDs: [CKRecord.ID] = []
        var metadata: [(name: String, data: Data)] = []
        var unreadable: [String] = []
        for record in records {
            if let sync = RecordCodec.decode(record) {
                names[record.recordID.recordName] = sync.name
                decoded.append(sync)
                decodedIDs.append(record.recordID)
                if isInZone(record.recordID) {
                    metadata.append((sync.name, RecordCodec.systemFields(of: record)))
                }
            } else {
                unreadable.append("\(record.recordID.recordName) (\(record.recordType))")
            }
        }
        Self.log.info("fetched \(records.count) records, \(decoded.count) readable")
        if !unreadable.isEmpty {
            let shown = unreadable.prefix(SyncFailure.partialLimit).joined(separator: ", ")
            Self.log.notice("skipped \(unreadable.count) fetched records with no workspace name: \(shown, privacy: .public)")
        }
        guard !decoded.isEmpty else { return }

        try await apply(decoded, from: decodedIDs)
        Self.log.info("applied \(decoded.count) records")
        for record in records where isInZone(record.recordID) {
            serverCopies[record.recordID.recordName] = record
        }
        try await store.saveSystemFields(metadata)
    }

    private func apply(_ records: [SyncRecord], from ids: [CKRecord.ID]) async throws {
        do {
            try await store.applyRecords(records)
        } catch {
            keepUnapplied(ids, after: error)
            throw error
        }
    }

    private func keepUnapplied(_ ids: [CKRecord.ID], after error: Error) {
        applyFailures += 1
        applyFailure = SyncFailure.status(for: error)
        for id in ids {
            unapplied[id] = applyFailures
        }
    }

    /// What the transport does after an upkeep: delete the expired ids from CloudKit, and fetch the
    /// refetch ids again, held images whose download was gone before they could be kept.
    public struct Upkeep: Equatable, Sendable {
        public var expired: [CKRecord.ID] = []
        public var refetch: [CKRecord.ID] = []
    }

    /// After the first fetch of a launch and then a day apart: forgets tombstones past retention, then
    /// tries held records again, since an update may read them now or the cause of a failed write
    /// may have cleared. Does nothing when it isn't due. It waits for a fetch that applied in full,
    /// since a row deleted here long ago may have been added back on another device, and deleting
    /// its record then would delete live data. Paused, it waits too, so nothing is deleted from an
    /// account the person hasn't chosen. A clock set back since the last one doesn't hold it off.
    public func upkeepIfDue(now: Date = Date()) async throws -> Upkeep {
        let isDue = lastUpkeep.map { abs(now.timeIntervalSince($0)) >= Self.upkeepEvery } ?? true
        guard isDue, hasFetchedSinceUpkeep, savesState else { return Upkeep() }

        lastUpkeep = now
        hasFetchedSinceUpkeep = false
        let gone = try await expired()
        let refetch = try await store.retryHeld()
        return Upkeep(
            expired: gone,
            refetch: refetch.map { CKRecord.ID(recordName: $0.storeName, zoneID: zone) }
        )
    }

    /// Tombstones past retention, as ids to delete from CloudKit. Every device deletes them, and a
    /// delete of a record already gone changes nothing.
    func expired() async throws -> [CKRecord.ID] {
        let gone = try await store.expire()
        for address in gone {
            serverCopies[address.storeName] = nil
            names[address.storeName] = nil
        }
        return gone.map { CKRecord.ID(recordName: $0.storeName, zoneID: zone) }
    }

    public func stateUpdated(_ state: Data) async throws {
        guard savesState else { return }

        try await store.setEngineState(state)
    }

    public func fetchStarted() {
        fetchTrouble = nil
    }

    /// The engine finished fetching one zone. A fetch it made by itself, as after a push, throws
    /// nowhere, so this is the only word of one that failed.
    public func zoneFetched(_ id: CKRecordZone.ID, error: CKError?) async throws {
        guard id.zoneName == zone.zoneName else { return }

        if let error {
            fetchTrouble = SyncFailure.status(for: error)
            return
        }
        try await fetchFinished()
    }

    public func zoneSaved(_ id: CKRecordZone.ID) {
        guard id.zoneName == zone.zoneName else { return }

        zoneTrouble = nil
    }

    public func zoneSaveFailed(_ id: CKRecordZone.ID, error: CKError) {
        guard id.zoneName == zone.zoneName else { return }

        zoneTrouble = SyncFailure.status(for: error)
    }

    /// Only for a fetch known to have reached iCloud. The engine's own "did fetch" isn't that: it
    /// follows every fetch started, offline ones included.
    public func fetchFinished() async throws {
        let reachedICloud = fetchTrouble == nil && accountTrouble == nil
        guard savesState, reachedICloud else { return }

        try await store.fetchFinished()
        hasFetchedSinceUpkeep = true
    }

    /// What an account change puts on the status line. Another Apple ID signing in pauses sync. The
    /// same one signing back in makes every change that failed meanwhile worth a send again.
    public func accountChanged(_ change: CKSyncEngine.Event.AccountChange.ChangeType) async throws
        -> SyncStatus?
    {
        switch change {
        case .signIn(let user):
            if try await Self.isAnotherUser(user, store: store) {
                try await pause(.accountChanged)
                return .accountChanged
            }
            accountTrouble = nil
            failing = []
            return .syncing()
        case .signOut:
            accountTrouble = .noAccount
            return .noAccount
        case .switchAccounts:
            try await pause(.accountChanged)
            return .accountChanged
        @unknown default:
            return nil
        }
    }

    /// Pauses sync when the deleted zone is this workspace's, and says why. Nil for any other zone.
    public func zoneDeleted(
        _ id: CKRecordZone.ID,
        reason: CKDatabase.DatabaseChange.Deletion.Reason
    ) async throws -> SyncStatus? {
        guard id == zone else { return nil }

        let status: SyncStatus = reason == .encryptedDataReset ? .encryptionReset : .zoneDeleted
        try await pause(status)
        return status
    }

    /// Holds sync as an account change when `user` isn't who the workspace joined as, returning why.
    static func holdUnlessJoinedAs(_ user: CKRecord.ID, store: ReplicaStore) async throws -> SyncStatus? {
        guard try await isAnotherUser(user, store: store) else { return nil }

        try await hold(.accountChanged, store: store)
        return .accountChanged
    }

    /// Keeps the first iCloud user the workspace joins as, and says whether `user` is any other. A sign-out then a sign-in as someone else reaches the engine as a
    /// plain sign-in, and a join lists and adopts whatever zones the account holds, so only this
    /// check stops one person's pages merging into another's. The person's choice forgets sync,
    /// which forgets the user too.
    private static func isAnotherUser(_ user: CKRecord.ID, store: ReplicaStore) async throws -> Bool {
        guard let joined = try await store.accountUser() else {
            try await store.setAccountUser(user.recordName)
            return false
        }
        guard joined != user.recordName else { return false }

        log.notice("iCloud is signed in as another user than the workspace joined as, so sync is held")
        return true
    }

    /// Paused before it's saved, so a write that fails still stops sync for this launch.
    private func pause(_ status: SyncStatus) async throws {
        paused = status
        try await Self.hold(status, store: store)
    }

    private static func hold(_ status: SyncStatus, store: ReplicaStore) async throws {
        if let name = holds.first(where: { $0.value == status })?.key {
            try await store.hold(name)
        }
    }
}
