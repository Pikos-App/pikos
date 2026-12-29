import CloudKit
import os

/// What the person sees on the one status line.
public enum SyncStatus: Equatable, Sendable {
    /// A fetch or send under way, with how many changes this fetch has brought in so far. iCloud
    /// doesn't say how many more are coming, so a fetch counts up rather than toward a total.
    case syncing(received: Int = 0)
    case upToDate
    /// No iCloud account, or iCloud Drive turned off.
    case noAccount
    /// Signed in, but iCloud isn't ready yet, such as new terms to accept or an account still
    /// being verified.
    case accountSettingUp
    /// Screen Time or a device management profile keeps this app from iCloud.
    case accountRestricted
    /// Signed in to a different Apple ID than before: the person confirms before a fresh join.
    case accountChanged
    /// The person deleted the workspace's data from iCloud settings: they choose whether to upload
    /// again or forget sync on this device, since re-uploading on its own would undo the deletion.
    case zoneDeleted
    /// The iCloud Keychain was reset, so the encrypted fields can't be read: the zone is deleted and
    /// everything uploaded again from this device.
    case encryptionReset
    /// The account's iCloud storage is full: changes wait on this device until there's room.
    case storageFull
    /// This device has no room to save what iCloud sends, or to get its own changes ready.
    case deviceFull
    /// iCloud can't be reached. Sync goes on by itself once it can.
    case offline
    /// iCloud is busy or asked this device to slow down. Sync tries again by itself, after this
    /// many seconds when CloudKit said.
    case retrying(after: TimeInterval?)
    /// Settled, except for this many records iCloud refused or this device couldn't build, and
    /// the reason most of them share.
    case unsent(Int, cause: UnsentCause?)
    case failed(String)

    /// Whether to warn where the person is working, not only in Settings. A busy iCloud retries by
    /// itself and records it refused are counted on the Settings line, so neither warns.
    public var isStopped: Bool {
        switch self {
        case .noAccount, .accountSettingUp, .accountRestricted, .accountChanged, .zoneDeleted, .encryptionReset, .storageFull, .deviceFull, .offline,
            .failed:
            true
        case .syncing, .upToDate, .retrying, .unsent:
            false
        }
    }

    /// Records that wait on this device until the next launch, since iCloud refused them or they
    /// couldn't be built.
    public var refused: Int {
        if case .unsent(let count, _) = self { return count }
        return 0
    }
}

/// Why records weren't sent.
public enum UnsentCause: Hashable, Sendable {
    /// iCloud refused them with this code.
    case refused(CKError.Code)
    /// This device couldn't build them from the workspace.
    case unbuildable
}

/// The CloudKit transport, over Apple's sync engine. It owns batching, retries, change tokens and
/// push; the workspace's engine owns every record and every merge.
@available(iOS 17.0, macOS 14.0, *)
public final class CloudKitSync: CKSyncEngineDelegate, @unchecked Sendable {
    private let coordinator: SyncCoordinator
    private let store: ReplicaStore
    private let database: CKDatabase
    private let onStatus: @Sendable (SyncStatus) -> Void
    private var engine: CKSyncEngine?
    /// Changes the fetch under way has written, reported after each batch so a long one shows progress.
    private var received = 0
    private var fetchRetryAfter = RetryAfter()
    private static let log = Logger(subsystem: "app.pikos", category: "sync")

    public init(
        store: ReplicaStore,
        container: CKContainer,
        zoneName: String,
        onStatus: @escaping @Sendable (SyncStatus) -> Void
    ) {
        self.store = store
        self.database = container.privateCloudDatabase
        self.coordinator = SyncCoordinator(
            store: store,
            zone: CKRecordZone.ID(zoneName: zoneName, ownerName: CKCurrentUserDefaultName)
        )
        self.onStatus = onStatus
    }

    /// The zone to start in, settled before the engine is made: two devices that turned sync on
    /// before either saw the other each made a zone, and the one whose zone lost moves into the
    /// other's and deletes its own.
    public static func join(store: ReplicaStore, container: CKContainer, ownZone: String)
        async throws -> String
    {
        let database = container.privateCloudDatabase
        let zones = try await accountZones(store: store) {
            try await database.allRecordZones().map(\.zoneID.zoneName)
        }
        let zone = try await store.join(zones: zones)
        log.info("account zones \(zones, privacy: .public), syncing in \(zone, privacy: .public)")

        let ownZoneLost = zone != ownZone && zones.contains(ownZone)
        if ownZoneLost {
            let id = CKRecordZone.ID(zoneName: ownZone, ownerName: CKCurrentUserDefaultName)
            _ = try await database.modifyRecordZones(saving: [], deleting: [id])
            log.info("moved from \(ownZone, privacy: .public) into \(zone, privacy: .public)")
        }

        return zone
    }

    /// Why sync waits on the person, kept from an earlier launch, or nil. Checked before `join`,
    /// which would otherwise list and settle zones in an account the person hasn't chosen.
    public static func held(store: ReplicaStore) async throws -> SyncStatus? {
        try await store.heldFor().flatMap { SyncCoordinator.holds[$0] }
    }

    /// As `held(store:)`, and also holds sync when iCloud is signed in as another user than the
    /// workspace joined as. Unreachable, the user can't be read, so the check waits for Apple's
    /// engine, which reports a switch against the user its saved state names.
    public static func held(store: ReplicaStore, container: CKContainer) async throws -> SyncStatus? {
        if let kept = try await held(store: store) { return kept }

        let user: CKRecord.ID
        do {
            user = try await container.userRecordID()
        } catch let error as CKError where unreachable.contains(error.code) {
            log.info("iCloud unreachable, so the account isn't checked before joining")
            return nil
        }
        return try await SyncCoordinator.holdUnlessJoinedAs(user, store: store)
    }

    private static let unreachable: Set<CKError.Code> = [
        .networkUnavailable, .networkFailure, .serviceUnavailable, .requestRateLimited, .serverResponseLost,
    ]

    /// The account's zones, or none when iCloud can't be reached and this device has synced before:
    /// joining with none keeps the zone it already has, so sync starts offline and Apple's engine
    /// sends and fetches once the network is back. A device that has never synced has no zone to
    /// keep, so it still fails. Zones made elsewhere meanwhile are settled at the next launch.
    static func accountZones(
        store: ReplicaStore,
        list: () async throws -> [String]
    ) async throws -> [String] {
        do {
            return try await list()
        } catch let error as CKError where unreachable.contains(error.code) {
            guard try await store.engineState() != nil else { throw error }

            log.info("iCloud unreachable, starting in the zone already joined")
            return []
        }
    }

    public func start() async throws {
        var state: CKSyncEngine.State.Serialization?
        if let saved = try await store.engineState() {
            do {
                state = try JSONDecoder().decode(CKSyncEngine.State.Serialization.self, from: saved)
            } catch {
                Self.log.error(
                    "saved sync state (\(saved.count) bytes) didn't read, so this device fetches everything again: \(error.localizedDescription, privacy: .public)"
                )
            }
        }
        let configuration = CKSyncEngine.Configuration(
            database: database,
            stateSerialization: state,
            delegate: self
        )
        let engine = CKSyncEngine(configuration)
        self.engine = engine
        engine.state.add(pendingDatabaseChanges: [.saveZone(CKRecordZone(zoneID: coordinator.zone))])
        await localChangesHappened()
    }

    /// Stops sending and fetching until `start` runs again.
    public func stop() async {
        await engine?.cancelOperations()
        engine = nil
    }

    /// Call after any local write, the app's own or one another process made: queues what's waiting
    /// to send and sends it now. Left to Apple's engine, a send waits on the system's schedule, which
    /// can hold a phone's edits for a day. A send that fails stays queued for the engine's own retry.
    public func localChangesHappened() async {
        await send(retryingFull: false)
    }

    private func send(retryingFull: Bool) async {
        let asked = ContinuousClock.now
        guard let engine, let ids = await queuePending(retryingFull: retryingFull) else { return }
        guard await coordinator.hasNewChanges(ids, retryingFull: retryingFull) else { return }

        do {
            try await engine.sendChanges()
            Self.log.info("sent \(ids.count) records \(Self.elapsed(since: asked), privacy: .public) after asked")
        } catch {
            await coordinator.sendFailed(ids)
            Self.log.error("\(SyncFailure.logLine("send", error), privacy: .public)")
            onStatus(SyncFailure.status(for: error))
        }
    }

    /// Hands what's waiting to the engine without asking it to send. Inside one of the engine's own
    /// callbacks this is all that's safe: `sendChanges` there traps in CloudKit and takes the app down.
    @discardableResult
    private func queuePending(retryingFull: Bool) async -> [CKRecord.ID]? {
        guard let engine else { return nil }

        do {
            let ids = try await coordinator.pending(retryingFull: retryingFull)
            engine.state.add(pendingRecordZoneChanges: ids.map { .saveRecord($0) })
            return ids
        } catch {
            Self.log.error("\(SyncFailure.logLine("queueing changes", error), privacy: .public)")
            onStatus(SyncFailure.status(for: error))
            return nil
        }
    }

    /// Apple's engine clears its pending lists at every account change, the zone's save included.
    private func queueAfterSignIn(_ engine: CKSyncEngine) async {
        guard await coordinator.paused == nil else { return }

        engine.state.add(pendingDatabaseChanges: [.saveZone(CKRecordZone(zoneID: coordinator.zone))])
        await queuePending(retryingFull: true)
    }

    /// Fetches now rather than waiting for a push: on launch, on foreground and focus, and every few
    /// minutes while focused, since push to an app outside the App Store is unproven. Tries
    /// a full iCloud again, and runs the daily upkeep after a fetch that worked, when it's due.
    /// Skipped while a busy iCloud's retry-after runs.
    public func fetchNow() async {
        let asked = ContinuousClock.now
        guard let engine, await coordinator.paused == nil else { return }

        let isICloudBusy = fetchRetryAfter.isWaiting(at: asked)
        if isICloudBusy {
            Self.log.info("fetch skipped: iCloud asked to wait")
            return
        }

        await queuePending(retryingFull: true)
        let started = ContinuousClock.now
        do {
            try await engine.fetchChanges()
            Self.log.info(
                "fetch started \(Self.elapsed(since: asked), privacy: .public) after asked, done \(Self.elapsed(since: started), privacy: .public) later"
            )
        } catch {
            Self.log.error("\(SyncFailure.logLine("fetch", error), privacy: .public)")
            let status = SyncFailure.status(for: error)
            fetchRetryAfter.failed(with: status, at: .now)
            onStatus(status)
            return
        }

        await markFetched()
        await retryUnapplied()
        await upkeep()
        await fetchMissingImages()
        // A fetch can queue rows to send again, which no local write announces.
        await send(retryingFull: true)
    }

    private func markFetched() async {
        do {
            try await coordinator.fetchFinished()
        } catch {
            Self.log.error("\(SyncFailure.logLine("marking the fetch", error), privacy: .public)")
            onStatus(SyncFailure.status(for: error))
        }
    }

    /// Runs whether or not this fetch brought anything, since the failed one may have been the
    /// engine's own, such as one a push started.
    private func retryUnapplied() async {
        guard await coordinator.hasUnapplied else { return }

        do {
            try await coordinator.retryUnapplied { try await self.recordsByID($0) }
        } catch {
            Self.log.error("\(SyncFailure.logLine("retrying unsaved changes", error), privacy: .public)")
            fetchRetryAfter.failed(with: SyncFailure.status(for: error), at: .now)
        }
        // Paused meanwhile, the status line already says why.
        if await coordinator.paused == nil {
            onStatus(await coordinator.settled)
        }
    }

    public func handleEvent(_ event: CKSyncEngine.Event, syncEngine: CKSyncEngine) async {
        Self.log.info("event: \(Self.summary(of: event), privacy: .public)")
        defer { Self.log.info("event handled") }
        guard await coordinator.paused == nil else { return }

        do {
            switch event {
            case .stateUpdate(let update):
                // Delivered after the fetched changes it records, so they're already applied.
                let data = try JSONEncoder().encode(update.stateSerialization)
                try await coordinator.stateUpdated(data)
            case .fetchedRecordZoneChanges(let changes):
                let writing = ContinuousClock.now
                let records = changes.modifications.map(\.record)
                // A cleanup's delete can still be queued from before another device wrote the record again.
                syncEngine.state.remove(pendingRecordZoneChanges: records.map { .deleteRecord($0.recordID) })
                try await coordinator.fetched(records, deleted: changes.deletions.map(\.recordID))
                await queuePending(retryingFull: false)
                Self.log.info("written in \(Self.elapsed(since: writing), privacy: .public)")
                received += changes.modifications.count + changes.deletions.count
                onStatus(.syncing(received: received))
            case .sentRecordZoneChanges(let sent):
                try await handleSent(sent, engine: syncEngine)
                // A batch that paused sync has already said why, which this would cover up.
                if await coordinator.paused == nil {
                    onStatus(.syncing(received: received))
                }
            case .sentDatabaseChanges(let sent):
                // A zone that couldn't be saved means nothing in it can be sent either.
                for zone in sent.savedZones {
                    await coordinator.zoneSaved(zone.zoneID)
                }
                for failure in sent.failedZoneSaves {
                    let phase = "saving zone \(failure.zone.zoneID.zoneName)"
                    Self.log.error("\(SyncFailure.logLine(phase, failure.error), privacy: .public)")
                    await coordinator.zoneSaveFailed(failure.zone.zoneID, error: failure.error)
                    onStatus(SyncFailure.status(for: failure.error))
                }
                for (id, error) in sent.failedZoneDeletes {
                    Self.log.error("\(SyncFailure.logLine("deleting zone \(id.zoneName)", error), privacy: .public)")
                }
            case .fetchedDatabaseChanges(let changes):
                for deletion in changes.deletions {
                    if let status = try await coordinator.zoneDeleted(deletion.zoneID, reason: deletion.reason) {
                        onStatus(status)
                    }
                }
            case .accountChange(let change):
                if let status = try await coordinator.accountChanged(change.changeType) {
                    onStatus(status)
                }
                if case .signIn = change.changeType {
                    await queueAfterSignIn(syncEngine)
                }
            case .willFetchChanges:
                received = 0
                await coordinator.fetchStarted()
                onStatus(.syncing())
            case .didFetchRecordZoneChanges(let fetched):
                if let error = fetched.error {
                    let phase = "fetching zone \(fetched.zoneID.zoneName)"
                    Self.log.error("\(SyncFailure.logLine(phase, error), privacy: .public)")
                }
                try await coordinator.zoneFetched(fetched.zoneID, error: fetched.error)
            case .willSendChanges:
                onStatus(.syncing(received: received))
            case .didFetchChanges:
                received = 0
                onStatus(await coordinator.settled)
            case .didSendChanges:
                onStatus(await coordinator.settled)
            default:
                break
            }
        } catch {
            Self.log.error("\(SyncFailure.logLine("handling \(Self.kind(of: event))", error), privacy: .public)")
            onStatus(await coordinator.paused ?? SyncFailure.status(for: error))
        }
    }

    /// An event's name without its payload, whose description prints the records it carries.
    static func kind(of event: CKSyncEngine.Event) -> String {
        switch event {
        case .stateUpdate: "stateUpdate"
        case .accountChange: "accountChange"
        case .fetchedDatabaseChanges: "fetchedDatabaseChanges"
        case .fetchedRecordZoneChanges: "fetchedRecordZoneChanges"
        case .sentDatabaseChanges: "sentDatabaseChanges"
        case .sentRecordZoneChanges: "sentRecordZoneChanges"
        case .willFetchChanges: "willFetchChanges"
        case .willFetchRecordZoneChanges: "willFetchRecordZoneChanges"
        case .didFetchRecordZoneChanges: "didFetchRecordZoneChanges"
        case .didFetchChanges: "didFetchChanges"
        case .willSendChanges: "willSendChanges"
        case .didSendChanges: "didSendChanges"
        @unknown default: "unknownEvent"
        }
    }

    /// What the log says about an event: its kind, how many records or zones it carried and the
    /// records' names. An event's own description prints every value its records hold, and an
    /// account change's prints the iCloud user's record ID.
    static func summary(of event: CKSyncEngine.Event) -> String {
        let kind = kind(of: event)
        switch event {
        case .fetchedRecordZoneChanges(let changes):
            let ids = changes.modifications.map(\.record.recordID) + changes.deletions.map(\.recordID)
            return "\(kind) \(changes.modifications.count) modified, \(changes.deletions.count) deleted\(names(ids))"
        case .sentRecordZoneChanges(let sent):
            let ids =
                sent.savedRecords.map(\.recordID) + sent.failedRecordSaves.map(\.record.recordID)
                + sent.deletedRecordIDs + Array(sent.failedRecordDeletes.keys)
            return
                "\(kind) \(sent.savedRecords.count) saved, \(sent.failedRecordSaves.count) failed, \(sent.deletedRecordIDs.count) deleted, \(sent.failedRecordDeletes.count) failed to delete\(names(ids))"
        case .fetchedDatabaseChanges(let changes):
            return "\(kind) \(changes.modifications.count) zones changed, \(changes.deletions.count) deleted"
        case .sentDatabaseChanges(let sent):
            return
                "\(kind) \(sent.savedZones.count) zones saved, \(sent.failedZoneSaves.count) failed, \(sent.deletedZoneIDs.count) deleted, \(sent.failedZoneDeletes.count) failed to delete"
        case .accountChange(let change):
            switch change.changeType {
            case .signIn: return "\(kind) signIn"
            case .signOut: return "\(kind) signOut"
            case .switchAccounts: return "\(kind) switchAccounts"
            @unknown default: return "\(kind) unknown"
            }
        default:
            return kind
        }
    }

    /// Milliseconds, as each leg's line in the sync report shows them, so a slow change can be
    /// traced to the leg that held it.
    static func elapsed(since start: ContinuousClock.Instant) -> String {
        let duration = ContinuousClock.now - start
        let ms = duration.components.seconds * 1000 + duration.components.attoseconds / 1_000_000_000_000_000
        return "\(ms) ms"
    }

    private static func names(_ ids: [CKRecord.ID]) -> String {
        guard !ids.isEmpty else { return "" }

        let shown = ids.prefix(SyncFailure.partialLimit).map(\.recordName).joined(separator: ", ")
        let more = ids.count > SyncFailure.partialLimit ? " and \(ids.count - SyncFailure.partialLimit) more" : ""
        return ": \(shown)\(more)"
    }

    public func nextRecordZoneChangeBatch(
        _ context: CKSyncEngine.SendChangesContext,
        syncEngine: CKSyncEngine
    ) async -> CKSyncEngine.RecordZoneChangeBatch? {
        let pending = syncEngine.state.pendingRecordZoneChanges.filter {
            context.options.scope.contains($0)
        }
        guard !pending.isEmpty else { return nil }
        let coordinator = self.coordinator
        return await CKSyncEngine.RecordZoneChangeBatch(pendingChanges: pending) { id in
            do {
                return try await coordinator.record(for: id)
            } catch {
                Self.log.error("building \(id.recordName) failed: \(error.localizedDescription, privacy: .public)")
                return nil
            }
        }
    }

    private func upkeep() async {
        guard let engine else { return }

        do {
            let upkeep = try await coordinator.upkeepIfDue()
            engine.state.add(pendingRecordZoneChanges: upkeep.expired.map { .deleteRecord($0) })
            if !upkeep.refetch.isEmpty {
                try await refetch(upkeep.refetch)
            }
        } catch {
            Self.log.error("\(SyncFailure.logLine("upkeep", error), privacy: .public)")
            onStatus(SyncFailure.status(for: error))
        }
    }

    private func fetchMissingImages() async {
        do {
            try await coordinator.fetchMissingImages { try await self.recordsByID($0) }
        } catch {
            Self.log.error("\(SyncFailure.logLine("fetching missing images", error), privacy: .public)")
            let status = SyncFailure.status(for: error)
            fetchRetryAfter.failed(with: status, at: .now)
            onStatus(status)
        }
    }

    /// Apple's engine hands back a record only when it changes, and an image never does, so a held
    /// one is asked for by id. One that doesn't come stays held until the next upkeep.
    private func refetch(_ ids: [CKRecord.ID]) async throws {
        let records = try await recordsByID(ids).records
        Self.log.info("fetched \(records.count) of \(ids.count) held images again")
        try await coordinator.fetched(records)
    }

    private func recordsByID(_ ids: [CKRecord.ID]) async throws -> SyncCoordinator.Refetched {
        let results = try await database.records(for: ids)
        var refetched = SyncCoordinator.Refetched()
        for (id, result) in results {
            switch result {
            case .success(let record):
                refetched.records.append(record)
            case .failure(let error):
                Self.log.error("\(SyncFailure.logLine("refetching \(id.recordName)", error), privacy: .public)")
                let isGone = (error as? CKError).map { Self.goneCodes.contains($0.code) } ?? false
                if isGone {
                    refetched.gone.append(id)
                }
            }
        }
        return refetched
    }

    private static let goneCodes: Set<CKError.Code> = [.unknownItem, .zoneNotFound, .userDeletedZone]

    private func handleSent(
        _ sent: CKSyncEngine.Event.SentRecordZoneChanges,
        engine: CKSyncEngine
    ) async throws {
        var again = try await coordinator.saved(sent.savedRecords)
        for failure in sent.failedRecordSaves {
            let id = failure.record.recordID
            switch failure.error.code {
            case .serverRecordChanged:
                if let server = failure.error.serverRecord {
                    again.append(try await coordinator.refused(over: server))
                }
            case .userDeletedZone:
                if let status = try await coordinator.zoneDeleted(id.zoneID, reason: .purged) {
                    onStatus(status)
                }
            case .zoneNotFound:
                engine.state.add(pendingDatabaseChanges: [.saveZone(CKRecordZone(zoneID: id.zoneID))])
                await coordinator.forgetServerCopy(id)
                again.append(id)
            case .unknownItem:
                await coordinator.forgetServerCopy(id)
                again.append(id)
            default:
                if await coordinator.failed(id, code: failure.error.code) {
                    again.append(id)
                }
            }
        }
        // Deletes are only of tombstones past retention, which every device deletes too, so one
        // that fails here is logged and left to the others.
        for (id, error) in sent.failedRecordDeletes where error.code != .unknownItem {
            Self.log.error("\(SyncFailure.logLine("deleting \(id.recordName)", error), privacy: .public)")
        }
        if !again.isEmpty {
            engine.state.add(pendingRecordZoneChanges: again.map { .saveRecord($0) })
        }
        // Building a page's body queues the images it shows, which no local write announces.
        await queuePending(retryingFull: false)
    }
}
