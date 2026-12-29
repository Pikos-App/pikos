import CloudKit
import XCTest

@testable import PikosSync

/// A workspace's engine in memory: pending records, what it built, what it was told was sent, and
/// what it applied.
actor FakeStore: ReplicaStore {
    var pending: [RecordAddress] = []
    var records: [String: SyncRecord] = [:]
    var editedSinceBuilt: Set<String> = []
    private(set) var sent: [(name: String, builtAt: String)] = []
    private(set) var applied: [SyncRecord] = []
    private(set) var state: Data?

    func queue(_ record: SyncRecord, storeName: String) {
        records[record.name] = record
        pending.append(RecordAddress(name: record.name, storeName: storeName))
    }

    func edit(_ name: String) { editedSinceBuilt.insert(name) }

    func unqueue(_ storeName: String) { pending.removeAll { $0.storeName == storeName } }

    func pendingRecords(limit: Int) async throws -> [RecordAddress] { Array(pending.prefix(limit)) }

    var isDeviceFull = false

    func fillDevice(_ isFull: Bool = true) { isDeviceFull = isFull }

    var unbuildable: Set<String> = []

    func failBuilding(_ name: String) { unbuildable.insert(name) }

    func buildRecords(names: [String]) async throws -> [OutgoingRecord] {
        if isDeviceFull { throw DeviceFull() }
        if names.contains(where: unbuildable.contains) { throw CocoaError(.fileReadCorruptFile) }
        return names.compactMap { name in
            guard let record = records[name],
                let address = pending.first(where: { $0.name == name })
            else { return nil }
            return OutgoingRecord(
                record: record,
                storeName: address.storeName,
                builtAt: "clock-1",
                systemFields: systemFields[name]
            )
        }
    }

    func recordsSent(_ sent: [(name: String, builtAt: String)]) async throws -> [String] {
        self.sent.append(contentsOf: sent)
        return sent.map(\.name).filter(editedSinceBuilt.contains)
    }

    var applyFails = false

    func failApplying(_ fails: Bool = true) { applyFails = fails }

    func applyRecords(_ records: [SyncRecord]) async throws {
        if isDeviceFull { throw DeviceFull() }
        if applyFails { throw CocoaError(.fileWriteUnknown) }
        applied.append(contentsOf: records)
        let live = Set(records.map(\.name))
        expiring.removeAll { live.contains($0.name) }
    }

    func engineState() async throws -> Data? { state }

    func setEngineState(_ state: Data) async throws { self.state = state }

    private(set) var fetchesFinished = 0

    func fetchFinished() async throws { fetchesFinished += 1 }

    var expiring: [RecordAddress] = []
    private(set) var upkeepSteps: [String] = []

    func expireLater(_ address: RecordAddress) { expiring.append(address) }

    func expire() async throws -> [RecordAddress] {
        upkeepSteps.append("expire")
        defer { expiring = [] }
        return expiring
    }

    private(set) var requeued: [String] = []

    func requeueDeleted(_ storeNames: [String]) async throws {
        if applyFails { throw CocoaError(.fileWriteUnknown) }
        requeued.append(contentsOf: storeNames)
    }

    var downloadsGone: [RecordAddress] = []

    func loseDownload(_ address: RecordAddress) { downloadsGone.append(address) }

    func retryHeld() async throws -> [RecordAddress] {
        upkeepSteps.append("retryHeld")
        return downloadsGone
    }

    var missing: [RecordAddress] = []
    private(set) var asked: [String] = []

    func loseImage(_ name: String) { missing.append(RecordAddress(name: name, storeName: name)) }

    func missingImages() async throws -> [RecordAddress] {
        missing.filter { !asked.contains($0.name) }
    }

    func imagesAsked(_ names: [String]) async throws { asked.append(contentsOf: names) }

    private(set) var systemFields: [String: Data] = [:]

    func saveSystemFields(_ fields: [(name: String, data: Data)]) async throws {
        for (name, data) in fields { systemFields[name] = data }
    }

    func join(zones: [String]) async throws -> String { zones.min() ?? "" }

    private var held: String?

    func heldFor() async throws -> String? { held }

    var holdFails = false

    func failHolding() { holdFails = true }

    func hold(_ reason: String) async throws {
        if holdFails { throw DeviceFull() }
        held = reason
    }

    private(set) var user: String?

    func accountUser() async throws -> String? { user }

    func setAccountUser(_ user: String) async throws { self.user = user }

    func forget() {
        held = nil
        user = nil
    }
}

let workspaceZone = CKRecordZone.ID(zoneName: "ws-test", ownerName: CKCurrentUserDefaultName)
/// The zone of a device that turned sync on before it saw this one. Apple's engine fetches every
/// zone in the account, so its records arrive here too.
private let otherDevicesZone = CKRecordZone.ID(zoneName: "ws-other", ownerName: CKCurrentUserDefaultName)

func page(_ id: String, title: String) -> SyncRecord {
    SyncRecord(
        name: "page:\(id)",
        fields: ["title_0": .text(title), "title_at": .text("0001"), "priority_0": .integer(2)]
    )
}

final class SyncCoordinatorTests: XCTestCase {
    func testAPendingRecordIsBuiltIntoAnEncryptedCloudKitRecord() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)

        let ids = try await coordinator.pending()
        let built = try await coordinator.record(for: ids[0])

        let record = try XCTUnwrap(built)
        XCTAssertEqual(record.recordType, "page")
        XCTAssertEqual(record.recordID.zoneID, workspaceZone)
        XCTAssertEqual(record.encryptedValues["title_0"] as? String, "Groceries")
        XCTAssertEqual(record.encryptedValues["priority_0"] as? Int64, 2)
        XCTAssertEqual(record.encryptedValues["record"] as? String, "page:p1")
    }

    // qa: CLOUD-126:2
    func testAnImageGoesAsACloudKitAssetAndComesBackAsTheFileItDownloaded() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).png")
        try Data("harbour".utf8).write(to: file)
        let store = FakeStore()
        let image = SyncRecord(
            name: "asset:\(file.lastPathComponent)",
            fields: ["born": .text("0001"), "file": .text(file.path)])
        await store.queue(image, storeName: image.name)
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)

        let ids = try await coordinator.pending()
        let built = try await coordinator.record(for: ids[0])
        let record = try XCTUnwrap(built)

        XCTAssertEqual((record["file"] as? CKAsset)?.fileURL, file)
        XCTAssertNil(record.encryptedValues["file"])
        XCTAssertEqual(RecordCodec.decode(record)?.fields["file"], .text(file.path))
    }

    func testABodyCutBelowTheLimitDropsTheFileItLastSyncedAs() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).json")
        try Data("the whole novel".utf8).write(to: file)
        let long = SyncRecord(name: "body:p1", fields: ["content_at": .text("0001"), "file": .text(file.path)])
        let short = SyncRecord(name: "body:p1", fields: ["content_at": .text("0002"), "content_0": .text("one line")])
        let server = RecordCodec.encode(OutgoingRecord(record: long, storeName: "body:p1", builtAt: ""), zone: workspaceZone)

        RecordCodec.fill(server, with: short)

        let arriving = try XCTUnwrap(RecordCodec.decode(server))
        XCTAssertNil(arriving.fields["file"])
        XCTAssertEqual(arriving.fields["content_0"], .text("one line"))
    }

    func testAFileNamedInATextFieldIsNotTakenAsOneToCopy() {
        let record = CKRecord(recordType: "asset", recordID: CKRecord.ID(recordName: "asset:x", zoneID: workspaceZone))
        record.encryptedValues["record"] = "asset:x"
        record.encryptedValues["file"] = "/etc/hosts"

        XCTAssertNil(RecordCodec.decode(record)?.fields["file"])
    }

    func testARecordStoredUnderAnEscapedNameKeepsItsRealName() async throws {
        let store = FakeStore()
        let tag = SyncRecord(name: "pagetag:p1/café", fields: ["born": .text("0001")])
        await store.queue(tag, storeName: "pagetag:p1/caf%C3%A9")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)

        let ids = try await coordinator.pending()
        let recordBuilt = try await coordinator.record(for: ids[0])
        let record = try XCTUnwrap(recordBuilt)

        XCTAssertEqual(record.recordID.recordName, "pagetag:p1/caf%C3%A9")
        XCTAssertEqual(RecordCodec.decode(record)?.name, "pagetag:p1/café")
    }

    func testASavedRecordIsReportedSentAndOneEditedMeanwhileGoesAgain() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        await store.queue(page("p2", title: "Laundry"), storeName: "page:p2")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()
        let firstBuilt = try await coordinator.record(for: ids[0])
        let first = try XCTUnwrap(firstBuilt)
        let secondBuilt = try await coordinator.record(for: ids[1])
        let second = try XCTUnwrap(secondBuilt)
        await store.edit("page:p2")

        let again = try await coordinator.saved([first, second])

        let sent = await store.sent.map(\.name)
        XCTAssertEqual(sent, ["page:p1", "page:p2"])
        XCTAssertEqual(again, [second.recordID])
    }

    // qa: CLOUD-113
    func testARefusedSaveMergesTheServerCopyAndBuildsTheNextSendOnIt() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()
        _ = try await coordinator.record(for: ids[0])
        let server = RecordCodec.encode(
            OutgoingRecord(record: page("p1", title: "From the Mac"), storeName: "page:p1", builtAt: ""),
            zone: workspaceZone
        )
        server.encryptedValues["stale_0"] = "left by an older build"

        let again = try await coordinator.refused(over: server)
        let nextBuilt = try await coordinator.record(for: again)
        let next = try XCTUnwrap(nextBuilt)

        let applied = await store.applied.map(\.name)
        XCTAssertEqual(applied, ["page:p1"])
        XCTAssertTrue(next === server, "the next send carries the server's change tag")
        XCTAssertEqual(next.encryptedValues["title_0"] as? String, "Groceries")
        XCTAssertNil(next.encryptedValues["stale_0"], "a field the record no longer has is cleared")
    }

    func testAnEditToAPageFetchedFromAnotherDevicesZoneIsSavedInThisDevicesZone() async throws {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let theirs = RecordCodec.encode(
            OutgoingRecord(record: page("p1", title: "From the Mac"), storeName: "page:p1", builtAt: ""),
            zone: otherDevicesZone
        )
        try await coordinator.fetched([theirs])
        await store.queue(page("p1", title: "Edited here"), storeName: "page:p1")

        let ids = try await coordinator.pending()
        let built = try await coordinator.record(for: ids[0])
        let afterRelaunch = SyncCoordinator(store: store, zone: workspaceZone)
        let idsAfterRelaunch = try await afterRelaunch.pending()
        let rebuilt = try await afterRelaunch.record(for: idsAfterRelaunch[0])

        let applied = await store.applied
        XCTAssertEqual(applied, [page("p1", title: "From the Mac")], "the other zone's page is still merged in")
        XCTAssertEqual(ids, [CKRecord.ID(recordName: "page:p1", zoneID: workspaceZone)])
        XCTAssertEqual(built?.recordID, ids[0], "the engine gets the save it asked for, so its pending save clears")
        XCTAssertEqual(built?.encryptedValues["title_0"] as? String, "Edited here")
        XCTAssertEqual(rebuilt?.recordID, ids[0], "the other zone's metadata isn't built on after a relaunch either")
    }

    func testAPendingSaveTheEngineStillHoldsForAnotherZoneIsNotBuilt() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        _ = try await coordinator.pending()

        let stray = try await coordinator.record(
            for: CKRecord.ID(recordName: "page:p1", zoneID: otherDevicesZone))

        XCTAssertNil(stray, "a record with another id than the one asked for leaves the pending save queued for good")
    }

    func testAFetchFromAnotherDevicesZoneLeavesThisZonesCopyOfTheSameRecordToBuildOn() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()
        let sentBuilt = try await coordinator.record(for: ids[0])
        let sent = try XCTUnwrap(sentBuilt)
        _ = try await coordinator.saved([sent])
        let keptBefore = await store.systemFields["page:p1"]
        let theirs = RecordCodec.encode(
            OutgoingRecord(record: page("p1", title: "From the Mac"), storeName: "page:p1", builtAt: ""),
            zone: otherDevicesZone
        )

        try await coordinator.fetched([theirs])
        let next = try await coordinator.record(for: ids[0])

        let keptAfter = await store.systemFields["page:p1"]
        XCTAssertNotNil(keptBefore)
        XCTAssertEqual(keptAfter, keptBefore, "the next launch builds on this zone's change tag, not the other's")
        XCTAssertTrue(next === sent, "the next send carries this zone's change tag")
    }

    func testFetchedRecordsAreAppliedAndOthersInTheZoneIgnored() async throws {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ours = RecordCodec.encode(
            OutgoingRecord(record: page("p1", title: "Groceries"), storeName: "page:p1", builtAt: ""),
            zone: workspaceZone
        )
        let stranger = CKRecord(
            recordType: "meta",
            recordID: CKRecord.ID(recordName: "meta", zoneID: workspaceZone)
        )

        try await coordinator.fetched([ours, stranger])

        let applied = await store.applied
        XCTAssertEqual(applied, [page("p1", title: "Groceries")])
    }

    func testTheEngineStateIsSavedThroughTheStore() async throws {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)

        try await coordinator.stateUpdated(Data([1, 2, 3]))

        let saved = await store.state
        XCTAssertEqual(saved, Data([1, 2, 3]))
    }

    // qa: CLOUD-114
    func testAfterFetchedRecordsFailToApplyNoLaterStateIsSavedSoTheNextLaunchFetchesThemAgain()
        async throws
    {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        try await coordinator.stateUpdated(Data([1]))
        await store.failApplying()
        let record = RecordCodec.encode(
            OutgoingRecord(record: page("p1", title: "Groceries"), storeName: "page:p1", builtAt: ""),
            zone: workspaceZone
        )

        do {
            try await coordinator.fetched([record])
            XCTFail("the failure reaches the transport")
        } catch {}
        try await coordinator.stateUpdated(Data([2]))
        try await coordinator.fetchFinished()

        let saved = await store.state
        let fetchesFinished = await store.fetchesFinished
        XCTAssertEqual(saved, Data([1]))
        XCTAssertEqual(fetchesFinished, 0, "a fetch that didn't apply isn't counted as one")
    }

    private func fetchedPage(_ title: String) -> CKRecord {
        RecordCodec.encode(
            OutgoingRecord(record: page("p1", title: title), storeName: "page:p1", builtAt: ""),
            zone: workspaceZone
        )
    }

    func testAChangeThatFailedToSaveHereKeepsTheWarningAndIsFetchedAgainWithoutARelaunch() async throws {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        await store.failApplying()
        try? await coordinator.fetched([fetchedPage("Groceries")])
        try await coordinator.fetchFinished()

        let warning = await coordinator.settled
        XCTAssertEqual(warning, SyncFailure.status(for: CocoaError(.fileWriteUnknown)))

        let again = fetchedPage("Groceries")
        try? await coordinator.retryUnapplied { _ in .init(records: [again]) }
        let stillWarning = await coordinator.settled
        XCTAssertEqual(stillWarning, warning, "a retry that fails too keeps it")

        await store.failApplying(false)
        try await coordinator.retryUnapplied { ids in
            XCTAssertEqual(ids, [again.recordID])
            return .init(records: [again])
        }
        try await coordinator.stateUpdated(Data([2]))

        let applied = await store.applied
        let settled = await coordinator.settled
        let state = await store.state
        XCTAssertEqual(applied.map(\.name), ["page:p1"])
        XCTAssertEqual(settled, .upToDate)
        XCTAssertEqual(state, Data([2]), "the engine's state is saved again once nothing is missing")
    }

    func testAnUnsavedChangeStaysWaitingUntilItsRecordComesBackOrIsGone() async throws {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        await store.failApplying()
        try? await coordinator.fetched([fetchedPage("Groceries")])
        await store.failApplying(false)

        try await coordinator.retryUnapplied { _ in .init() }
        let isWaiting = await coordinator.hasUnapplied
        try await coordinator.retryUnapplied { ids in .init(gone: ids) }
        let settled = await coordinator.settled

        XCTAssertTrue(isWaiting)
        XCTAssertEqual(settled, .upToDate)
    }

    func testANewerChangeThatFailsToSaveDuringARetryStillWaits() async throws {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        await store.failApplying()
        try? await coordinator.fetched([fetchedPage("Groceries")])
        let older = fetchedPage("Groceries")
        let newer = fetchedPage("Groceries for Sunday")

        try await coordinator.retryUnapplied { _ in
            try? await coordinator.fetched([newer])
            await store.failApplying(false)
            return .init(records: [older])
        }

        let isWaiting = await coordinator.hasUnapplied
        XCTAssertTrue(isWaiting)
    }

    func testAnEditIsNotBuiltOnAServerCopyThatFailedToSaveHere() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Edited here"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()
        let taken = CKRecord(recordType: "takenIn", recordID: ids[0])
        _ = try await coordinator.saved([taken])
        let neverTaken = CKRecord(recordType: "neverTakenIn", recordID: ids[0])
        RecordCodec.fill(neverTaken, with: page("p1", title: "Edited elsewhere"))
        await store.failApplying()

        try? await coordinator.fetched([neverTaken])
        let afterFetch = try await coordinator.record(for: ids[0])
        _ = try? await coordinator.refused(over: neverTaken)
        let afterRefusal = try await coordinator.record(for: ids[0])
        let warning = await coordinator.settled

        XCTAssertEqual(afterFetch?.recordType, "takenIn", "iCloud refuses it as stale, so it's merged")
        XCTAssertEqual(afterRefusal?.recordType, "takenIn")
        XCTAssertNotEqual(warning, .upToDate)

        await store.failApplying(false)
        _ = try await coordinator.refused(over: neverTaken)
        let merged = try await coordinator.record(for: ids[0])
        let settled = await coordinator.settled
        XCTAssertEqual(merged?.recordType, "neverTakenIn")
        XCTAssertEqual(settled, .upToDate)
    }

    func testAFetchThatFoundNothingStillCountsAsOne() async throws {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)

        try await coordinator.fetched([])
        try await coordinator.fetchFinished()

        let fetchesFinished = await store.fetchesFinished
        XCTAssertEqual(fetchesFinished, 1)
    }

    func testAMissingImageIsAskedForByIdAndArrives() async throws {
        let store = FakeStore()
        await store.loseImage("asset:harbour.png")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let image = SyncRecord(name: "asset:harbour.png", fields: ["born": .text("0001")])

        try await coordinator.fetchMissingImages { ids in
            XCTAssertEqual(ids, [CKRecord.ID(recordName: "asset:harbour.png", zoneID: workspaceZone)])
            return .init(records: [
                RecordCodec.encode(
                    OutgoingRecord(record: image, storeName: image.name, builtAt: ""), zone: workspaceZone)
            ])
        }

        let applied = await store.applied
        XCTAssertEqual(applied.map(\.name), ["asset:harbour.png"])
    }

    func testOnlyAMissingImageICloudAnsweredForCountsAsAsked() async throws {
        let store = FakeStore()
        await store.loseImage("asset:gone.png")
        await store.loseImage("asset:unreachable.png")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)

        try await coordinator.fetchMissingImages { ids in
            .init(gone: ids.filter { $0.recordName == "asset:gone.png" })
        }

        let asked = await store.asked
        XCTAssertEqual(asked, ["asset:gone.png"])
    }

    func testMissingImagesAreAskedForInRequestsCloudKitAccepts() async throws {
        let store = FakeStore()
        let count = SyncCoordinator.refetchLimit + 1
        for i in 0..<count { await store.loseImage("asset:\(i).png") }
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)

        try await coordinator.fetchMissingImages { ids in
            XCTAssertLessThanOrEqual(ids.count, SyncCoordinator.refetchLimit)
            return .init(gone: ids)
        }

        let asked = await store.asked
        XCTAssertEqual(asked.count, count)
    }

    func testExpiredTombstonesBecomeCloudKitDeletions() async throws {
        let store = FakeStore()
        await store.expireLater(RecordAddress(name: "page:old", storeName: "page:old"))
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)

        let ids = try await coordinator.expired()

        XCTAssertEqual(ids, [CKRecord.ID(recordName: "page:old", zoneID: workspaceZone)])
    }

    func testUpkeepExpiresThenRetriesHeldRecordsAtLaunchAndThenOnceADay() async throws {
        let store = FakeStore()
        await store.expireLater(RecordAddress(name: "page:old", storeName: "page:old"))
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let launch = Date(timeIntervalSince1970: 1_000_000)

        try await coordinator.fetchFinished()
        let atLaunch = try await coordinator.upkeepIfDue(now: launch)
        try await coordinator.fetchFinished()
        let anHourLater = try await coordinator.upkeepIfDue(now: launch.addingTimeInterval(3_600))
        let stepsWithinTheDay = await store.upkeepSteps
        try await coordinator.fetchFinished()
        _ = try await coordinator.upkeepIfDue(now: launch.addingTimeInterval(24 * 3_600))

        XCTAssertEqual(atLaunch.expired, [CKRecord.ID(recordName: "page:old", zoneID: workspaceZone)])
        XCTAssertEqual(anHourLater, SyncCoordinator.Upkeep())
        XCTAssertEqual(stepsWithinTheDay, ["expire", "retryHeld"])
        let steps = await store.upkeepSteps
        XCTAssertEqual(steps, ["expire", "retryHeld", "expire", "retryHeld"])
    }

    // qa: IOS-233:5
    func testUpkeepRunsAgainOnceAClockThatRanAheadIsSetBack() async throws {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let now = Date(timeIntervalSince1970: 1_000_000_000)

        try await coordinator.fetchFinished()
        _ = try await coordinator.upkeepIfDue(now: now.addingTimeInterval(60 * 24 * 3_600))
        try await coordinator.fetchFinished()
        _ = try await coordinator.upkeepIfDue(now: now)

        let steps = await store.upkeepSteps
        XCTAssertEqual(steps, ["expire", "retryHeld", "expire", "retryHeld"])
    }

    func testUpkeepWaitsForAFetchSoARowAddedBackOnAnotherDeviceIsNotDeleted() async throws {
        let store = FakeStore()
        await store.expireLater(RecordAddress(name: "page:old", storeName: "page:old"))
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let addedBack = RecordCodec.encode(
            OutgoingRecord(record: page("old", title: "Added back"), storeName: "page:old", builtAt: ""),
            zone: workspaceZone
        )

        let beforeFetch = try await coordinator.upkeepIfDue()
        try await coordinator.fetched([addedBack])
        try await coordinator.fetchFinished()
        let afterFetch = try await coordinator.upkeepIfDue()

        XCTAssertEqual(beforeFetch, SyncCoordinator.Upkeep())
        XCTAssertEqual(afterFetch, SyncCoordinator.Upkeep())
        let steps = await store.upkeepSteps
        XCTAssertEqual(steps, ["expire", "retryHeld"], "the cleanup still ran, after the fetch")
    }

    func testUpkeepDeletesNothingAfterAFetchThatFailedToApply() async throws {
        let store = FakeStore()
        await store.expireLater(RecordAddress(name: "page:old", storeName: "page:old"))
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let addedBack = RecordCodec.encode(
            OutgoingRecord(record: page("old", title: "Added back"), storeName: "page:old", builtAt: ""),
            zone: workspaceZone
        )
        try await coordinator.fetchFinished()
        await store.failApplying()

        try? await coordinator.fetched([addedBack])
        try await coordinator.fetchFinished()
        let upkeep = try await coordinator.upkeepIfDue()

        XCTAssertEqual(upkeep, SyncCoordinator.Upkeep())
    }

    func testARecordGoneFromICloudIsSentAsANewOneRatherThanOnItsOldChangeTag() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()
        let savedCopy = CKRecord(recordType: "savedCopy", recordID: ids[0])
        try await store.saveSystemFields([("page:p1", RecordCodec.systemFields(of: savedCopy))])

        let first = try await coordinator.record(for: ids[0])
        await coordinator.forgetServerCopy(ids[0])
        let again = try await coordinator.record(for: ids[0])

        XCTAssertEqual(first?.recordType, "savedCopy")
        XCTAssertEqual(again?.recordType, "page")
        XCTAssertEqual(again?.encryptedValues["title_0"] as? String, "Groceries")
    }

    func testARecordDeletedFromICloudIsQueuedAgainAsANewOne() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Added back"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()
        _ = try await coordinator.saved([CKRecord(recordType: "savedCopy", recordID: ids[0])])
        let elsewhere = CKRecord.ID(recordName: "page:p2", zoneID: otherDevicesZone)

        try await coordinator.fetched([], deleted: [ids[0], elsewhere])
        let again = try await coordinator.record(for: ids[0])
        let isWaiting = await coordinator.hasUnapplied

        let requeued = await store.requeued
        XCTAssertEqual(requeued, ["page:p1"])
        XCTAssertEqual(again?.recordType, "page")
        XCTAssertFalse(isWaiting)
    }

    func testADeletionThatFailedToSaveIsTakenAtTheNextTry() async throws {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let gone = CKRecord.ID(recordName: "page:old", zoneID: workspaceZone)
        await store.failApplying()

        try? await coordinator.fetched([fetchedPage("Groceries")], deleted: [gone])
        try await coordinator.stateUpdated(Data("past the deletion".utf8))
        let state = await store.state
        await store.failApplying(false)
        try await coordinator.retryUnapplied { ids in .init(gone: ids) }

        XCTAssertNil(state)
        let requeued = await store.requeued
        XCTAssertTrue(requeued.contains("page:old"))
        let settled = await coordinator.settled
        XCTAssertEqual(settled, .upToDate)
    }

    func testUpkeepWaitsWhileSyncIsPausedSoNothingIsDeletedFromAnotherAccount() async throws {
        let store = FakeStore()
        await store.expireLater(RecordAddress(name: "page:old", storeName: "page:old"))
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        try await coordinator.fetchFinished()
        _ = try await coordinator.zoneDeleted(workspaceZone, reason: .purged)

        let upkeep = try await coordinator.upkeepIfDue()

        XCTAssertEqual(upkeep, SyncCoordinator.Upkeep())
        let steps = await store.upkeepSteps
        XCTAssertEqual(steps, [])
    }

    func testAHeldImageWhoseDownloadIsGoneIsFetchedAgainAtUpkeep() async throws {
        let store = FakeStore()
        await store.loseDownload(RecordAddress(name: "asset:a.png", storeName: "asset:a.png"))
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        try await coordinator.fetchFinished()

        let upkeep = try await coordinator.upkeepIfDue()

        XCTAssertEqual(upkeep.refetch, [CKRecord.ID(recordName: "asset:a.png", zoneID: workspaceZone)])
    }

    // qa: CLOUD-122
    func testAnotherAccountSigningInPausesSyncUntilThePersonChoosesToSyncWithIt() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let queued = try await coordinator.pending()
        let theirs = RecordCodec.encode(
            OutgoingRecord(record: page("p2", title: "Their page"), storeName: "page:p2", builtAt: ""),
            zone: workspaceZone
        )

        let status = try await coordinator.accountChanged(
            .switchAccounts(
                previousUser: CKRecord.ID(recordName: "_alex"),
                currentUser: CKRecord.ID(recordName: "_someone")))
        let heldAtRelaunch = try await CloudKitSync.held(store: store)
        let pendingWhilePaused = try await coordinator.pending()
        let built = try await coordinator.record(for: queued[0])
        try await coordinator.fetched([theirs])
        try await coordinator.stateUpdated(Data([1]))

        let line = SyncStatusLine(status: status, queue: .init(toSend: 1, needsUpdate: false, lastFetch: nil))
        XCTAssertEqual(line.text, "This device is signed in to a different iCloud account, so sync is paused.")
        XCTAssertEqual(line.action, .useThisAccount)
        XCTAssertEqual(pendingWhilePaused, [], "nothing is sent into the other account")
        XCTAssertNil(built)
        let applied = await store.applied
        XCTAssertEqual(applied, [], "nothing of the other account's is applied here")
        let saved = await store.state
        XCTAssertNil(saved)
        XCTAssertEqual(heldAtRelaunch, .accountChanged, "a relaunch before choosing stays paused")

        await store.forget()
        let heldAfterChoosing = try await CloudKitSync.held(store: store)
        XCTAssertNil(heldAfterChoosing)
        let afterChoosing = SyncCoordinator(store: store, zone: workspaceZone)
        let sentAfterChoosing = try await afterChoosing.pending()
        XCTAssertEqual(sentAfterChoosing, queued)
    }

    // qa: CLOUD-147:2
    func testJoiningAsAnotherUserThanTheFirstJoinHoldsSyncUntilThePersonChooses() async throws {
        let store = FakeStore()

        let first = try await SyncCoordinator.holdUnlessJoinedAs(CKRecord.ID(recordName: "_alex"), store: store)
        let again = try await SyncCoordinator.holdUnlessJoinedAs(CKRecord.ID(recordName: "_alex"), store: store)
        let heldBeforeSomeoneElse = try await CloudKitSync.held(store: store)
        let someoneElse = try await SyncCoordinator.holdUnlessJoinedAs(
            CKRecord.ID(recordName: "_someone"), store: store)
        let heldAtRelaunch = try await CloudKitSync.held(store: store)

        XCTAssertNil(first, "the first join is taken as the workspace's account")
        XCTAssertNil(again)
        XCTAssertNil(heldBeforeSomeoneElse)
        XCTAssertEqual(someoneElse, .accountChanged)
        XCTAssertEqual(heldAtRelaunch, .accountChanged, "nothing joins their zones before the person chooses")
        let kept = await store.user
        XCTAssertEqual(kept, "_alex")

        await store.forget()
        let afterChoosing = try await SyncCoordinator.holdUnlessJoinedAs(
            CKRecord.ID(recordName: "_someone"), store: store)
        XCTAssertNil(afterChoosing, "choosing the new account starts the workspace over in it")
    }

    // qa: CLOUD-147:2
    func testASignInAsAnotherUserAfterASignOutPausesSyncAsAnAccountChange() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let queued = try await coordinator.pending()

        let signedIn = try await coordinator.accountChanged(.signIn(currentUser: CKRecord.ID(recordName: "_alex")))
        let signedOut = try await coordinator.accountChanged(.signOut(previousUser: CKRecord.ID(recordName: "_alex")))
        let backAsSelf = try await coordinator.accountChanged(.signIn(currentUser: CKRecord.ID(recordName: "_alex")))
        let pendingAsSelf = try await coordinator.pending()
        let someoneElse = try await coordinator.accountChanged(
            .signIn(currentUser: CKRecord.ID(recordName: "_someone")))
        let pendingWhilePaused = try await coordinator.pending()
        let heldAtRelaunch = try await CloudKitSync.held(store: store)

        XCTAssertEqual(signedIn, .syncing())
        XCTAssertEqual(signedOut, .noAccount)
        XCTAssertEqual(backAsSelf, .syncing())
        XCTAssertEqual(pendingAsSelf, queued)
        XCTAssertEqual(someoneElse, .accountChanged)
        XCTAssertEqual(pendingWhilePaused, [], "nothing is sent into the other account")
        XCTAssertEqual(heldAtRelaunch, .accountChanged)
    }

    // qa: CLOUD-123
    func testDeletingTheWorkspacesICloudDataPausesSyncUntilThePersonChoosesToUploadAgain() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let queued = try await coordinator.pending()

        let otherStatus = try await coordinator.zoneDeleted(otherDevicesZone, reason: .purged)
        let stillSending = try await coordinator.pending()
        let heldForAnotherZone = try await CloudKitSync.held(store: store)
        let status = try await coordinator.zoneDeleted(workspaceZone, reason: .purged)
        let heldAtRelaunch = try await CloudKitSync.held(store: store)
        let pendingWhilePaused = try await coordinator.pending()
        let built = try await coordinator.record(for: queued[0])

        XCTAssertNil(otherStatus, "another zone's deletion leaves sync going")
        XCTAssertEqual(stillSending, queued)
        let line = SyncStatusLine(status: status, queue: .init(toSend: 1, needsUpdate: false, lastFetch: nil))
        XCTAssertEqual(line.text, "Pikos’s data was deleted from iCloud, so sync is paused.")
        XCTAssertEqual(line.action, .uploadAgain)
        XCTAssertEqual(pendingWhilePaused, [], "nothing goes back up on its own")
        XCTAssertNil(built)
        XCTAssertNil(heldForAnotherZone)
        XCTAssertEqual(heldAtRelaunch, .zoneDeleted, "a relaunch before choosing stays paused")

        await store.forget()
        let afterChoosing = SyncCoordinator(store: store, zone: workspaceZone)
        let sentAfterChoosing = try await afterChoosing.pending()
        XCTAssertEqual(sentAfterChoosing, queued)
    }

    // qa: CLOUD-138
    func testARecordICloudRefusesForGoodIsNotSentAgainWhileATransientFailureIs() async throws {
        let store = FakeStore()
        let refusals: [CKError.Code] = [.limitExceeded, .invalidArguments, .serverRejectedRequest]
        for (index, title) in ["Groceries", "Laundry", "Taxes", "Dentist", "Garden"].enumerated() {
            await store.queue(page("p\(index)", title: title), storeName: "page:p\(index)")
        }
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()
        for id in ids.prefix(4) {
            _ = try await coordinator.record(for: id)
        }
        await store.failBuilding("page:p4")

        var sentAgain: [Bool] = []
        for (id, code) in zip(ids, refusals) {
            sentAgain.append(await coordinator.failed(id, code: code))
        }
        let busyAgain = await coordinator.failed(ids[3], code: .zoneBusy)
        let unbuilt = try? await coordinator.record(for: ids[4])
        let stillPending = try await coordinator.pending()
        let rebuilt = try await coordinator.record(for: ids[1])
        let status = await coordinator.settled

        XCTAssertEqual(sentAgain, [false, false, false])
        XCTAssertTrue(busyAgain)
        XCTAssertNil(unbuilt)
        XCTAssertEqual(stillPending, [ids[3]], "neither a refused record nor one that can't be built goes again")
        XCTAssertNil(rebuilt)
        let line = SyncStatusLine(status: status, queue: .init(toSend: 5, needsUpdate: false, lastFetch: nil))
        XCTAssertEqual(
            line.text,
            "5 changes waiting to send · 4 couldn’t be sent, mainly: iCloud rejected a field in them. \(SyncStatusLine.reassurance)",
            "a four-way tie names the lowest code, the same on every read")

        let afterRelaunch = SyncCoordinator(store: store, zone: workspaceZone)
        let pendingAfterRelaunch = try await afterRelaunch.pending()
        XCTAssertEqual(pendingAfterRelaunch, ids)
    }

    func testRecordsThatCouldntBeSentSayWhatMostOfThemFailedWith() async throws {
        let store = FakeStore()
        for index in 0..<3 {
            await store.queue(page("p\(index)", title: "Long \(index)"), storeName: "page:p\(index)")
        }
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()

        _ = await coordinator.failed(ids[0], code: .limitExceeded)
        let oneStatus = await coordinator.settled
        _ = await coordinator.failed(ids[1], code: .invalidArguments)
        _ = await coordinator.failed(ids[2], code: .limitExceeded)
        let status = await coordinator.settled

        let empty = SyncStatusLine.Queue(toSend: 0, needsUpdate: false, lastFetch: nil)
        XCTAssertEqual(SyncStatusLine(status: oneStatus, queue: empty).text, "Up to date · 1 couldn’t be sent: too large for iCloud")
        XCTAssertEqual(SyncStatusLine(status: status, queue: empty).text, "Up to date · 3 couldn’t be sent, mainly: too large for iCloud")
    }

    // qa: CLOUD-139:2
    func testAFullICloudSaysSoAndIsTriedAgainOnlyByAFetchUntilASaveGoesThrough() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()
        _ = try await coordinator.record(for: ids[0])

        let sendAgain = await coordinator.failed(ids[0], code: .quotaExceeded)
        let status = await coordinator.settled
        let afterASend = try await coordinator.pending()
        let onAFetch = try await coordinator.pending(retryingFull: true)
        let retriedBuilt = try await coordinator.record(for: onAFetch[0])
        let retried = try XCTUnwrap(retriedBuilt)
        _ = try await coordinator.saved([retried])
        let statusOnceSaved = await coordinator.settled

        XCTAssertFalse(sendAgain)
        let line = SyncStatusLine(status: status, queue: .init(toSend: 1, needsUpdate: false, lastFetch: nil))
        XCTAssertEqual(
            line.text,
            "Your iCloud storage is full, so sync is paused. Free some up or get more in the Settings app. Your changes are saved on this device and send once there’s room.")
        XCTAssertEqual(afterASend, [], "a full account isn't sent to after every send")
        XCTAssertEqual(onAFetch, ids)
        XCTAssertEqual(statusOnceSaved, .upToDate)
    }

    func testASavedRecordsCloudKitMetadataIsKeptAndANewCoordinatorBuildsOnIt() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let first = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await first.pending()
        let sentBuilt = try await first.record(for: ids[0])
        let sent = try XCTUnwrap(sentBuilt)
        _ = try await first.saved([sent])

        let afterRelaunch = SyncCoordinator(store: store, zone: workspaceZone)
        let againIds = try await afterRelaunch.pending()
        let rebuiltBuilt = try await afterRelaunch.record(for: againIds[0])
        let rebuilt = try XCTUnwrap(rebuiltBuilt)

        let kept = await store.systemFields["page:p1"]
        XCTAssertNotNil(kept)
        XCTAssertEqual(rebuilt.recordID, sent.recordID)
        XCTAssertEqual(rebuilt.encryptedValues["title_0"] as? String, "Groceries")
    }

    func testADeviceThatHasSyncedStartsInItsOwnZoneWhenICloudIsUnreachable() async throws {
        let store = FakeStore()
        try await store.setEngineState(Data("saved".utf8))

        let zones = try await CloudKitSync.accountZones(store: store) {
            throw CKError(.networkUnavailable)
        }

        XCTAssertEqual(zones, [])
    }

    func testADeviceThatHasNeverSyncedStillFailsWhenICloudIsUnreachable() async {
        let store = FakeStore()

        do {
            _ = try await CloudKitSync.accountZones(store: store) { throw CKError(.networkUnavailable) }
            XCTFail("started with no zone settled")
        } catch {
            XCTAssertEqual((error as? CKError)?.code, .networkUnavailable)
        }
    }

    func testARecordThatKeepsFailingIsNotSentAgainUntilSomethingElseChanges() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Too big"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let stuck = try await coordinator.pending()
        _ = await coordinator.failed(stuck[0], code: .networkFailure)

        let retriesStuck = await coordinator.hasNewChanges(try await coordinator.pending())
        await store.queue(page("p2", title: "Laundry"), storeName: "page:p2")
        let sendsNewEdit = await coordinator.hasNewChanges(try await coordinator.pending())

        XCTAssertFalse(retriesStuck)
        XCTAssertTrue(sendsNewEdit)
    }

    func testAfterASendFailsOfflineNothingIsSentAgainUntilAnotherEdit() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()

        await coordinator.sendFailed(ids)

        let retries = await coordinator.hasNewChanges(try await coordinator.pending())
        XCTAssertFalse(retries)
    }

    func testOnceAFailingRecordIsSavedItsNextEditSendsAtOnce() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()
        _ = await coordinator.failed(ids[0], code: .networkFailure)
        let builtAgain = try await coordinator.record(for: ids[0])
        _ = try await coordinator.saved([try XCTUnwrap(builtAgain)])

        let sendsNextEdit = await coordinator.hasNewChanges(try await coordinator.pending())

        XCTAssertTrue(sendsNextEdit)
    }

    // qa: CLOUD-153:4
    func testChangesAFullDeviceCouldNotPrepareSayWhyAndGoOnceThereIsRoom() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Lisbon"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()

        await store.fillDevice()
        do {
            _ = try await coordinator.record(for: ids[0])
            XCTFail("a full device can't prepare a record")
        } catch {
            XCTAssertEqual(SyncFailure.status(for: error), .deviceFull)
        }
        let whileFull = await coordinator.settled
        XCTAssertEqual(whileFull, .deviceFull)

        await store.fillDevice(false)
        let again = try await coordinator.pending()
        XCTAssertEqual(again, ids, "the change still waits, without a relaunch")
        let built = try await coordinator.record(for: ids[0])
        XCTAssertNotNil(built)
        let settled = await coordinator.settled
        XCTAssertEqual(settled, .upToDate)
    }

    // qa: CLOUD-153:4
    func testChangesFromICloudAFullDeviceCouldNotSaveLandAtTheNextFetchOnceThereIsRoom() async throws {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let id = CKRecord.ID(recordName: "page:p1", zoneID: workspaceZone)
        let outgoing = OutgoingRecord(
            record: page("p1", title: "Lisbon"), storeName: "page:p1", builtAt: "clock-1")
        let record = RecordCodec.encode(outgoing, zone: workspaceZone)

        await store.fillDevice()
        try? await coordinator.fetched([record])
        try await coordinator.stateUpdated(Data("past it".utf8))
        let whileFull = await coordinator.settled
        XCTAssertEqual(whileFull, .deviceFull)
        let saved = await store.state
        XCTAssertNil(saved, "a relaunch fetches it again too")

        await store.fillDevice(false)
        try await coordinator.retryUnapplied { asked in
            XCTAssertEqual(asked, [id])
            return .init(records: [record])
        }

        let applied = await store.applied
        XCTAssertEqual(applied.map(\.name), ["page:p1"])
        let settled = await coordinator.settled
        XCTAssertEqual(settled, .upToDate)
    }

    // qa: CLOUD-154:2
    func testANetworkThatDropsPartwayThroughASendKeepsEveryChangeItDidNotConfirm() async throws {
        let store = FakeStore()
        for id in ["p1", "p2", "p3"] {
            await store.queue(page(id, title: id), storeName: "page:\(id)")
        }
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()
        var built: [CKRecord] = []
        for id in ids {
            let record = try await coordinator.record(for: id)
            built.append(try XCTUnwrap(record))
        }

        _ = try await coordinator.saved([built[0]])
        for id in ids.dropFirst() {
            let isQueuedAgain = await coordinator.failed(id, code: .networkFailure)
            XCTAssertTrue(isQueuedAgain)
        }

        let sent = await store.sent
        XCTAssertEqual(sent.map(\.name), ["page:p1"])
        for id in ids.dropFirst() {
            let again = try await coordinator.record(for: id)
            XCTAssertNotNil(again, "it goes once the network is back")
        }
    }

    func testAFetchThatStoppedPartwaySaysWhyAndDoesNotCountAsOne() async throws {
        let store = FakeStore()
        await store.expireLater(RecordAddress(name: "page:old", storeName: "page:old"))
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)

        await coordinator.fetchStarted()
        try await coordinator.zoneFetched(workspaceZone, error: CKError(.networkFailure))
        let status = await coordinator.settled
        try await coordinator.fetchFinished()
        let upkeep = try await coordinator.upkeepIfDue()

        XCTAssertEqual(status, .offline)
        XCTAssertEqual(upkeep, SyncCoordinator.Upkeep())
        let afterFailing = await store.fetchesFinished
        XCTAssertEqual(afterFailing, 0)

        await coordinator.fetchStarted()
        try await coordinator.zoneFetched(workspaceZone, error: nil)
        let settled = await coordinator.settled
        XCTAssertEqual(settled, .upToDate)
        let afterWorking = await store.fetchesFinished
        XCTAssertEqual(afterWorking, 1)
    }

    func testAFetchWhileSignedOutDoesNotCountAsOne() async throws {
        let store = FakeStore()
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        _ = try await coordinator.accountChanged(.signOut(previousUser: CKRecord.ID(recordName: "me")))

        try await coordinator.fetchFinished()

        let finished = await store.fetchesFinished
        XCTAssertEqual(finished, 0)
    }

    func testAZoneICloudWouldNotSaveKeepsTheLineFromSayingUpToDateUntilItIsSaved() async {
        let coordinator = SyncCoordinator(store: FakeStore(), zone: workspaceZone)

        await coordinator.zoneSaveFailed(workspaceZone, error: CKError(.quotaExceeded))
        let whileRefused = await coordinator.settled
        await coordinator.zoneSaved(workspaceZone)
        let onceSaved = await coordinator.settled

        XCTAssertEqual(whileRefused, .storageFull)
        XCTAssertEqual(onceSaved, .upToDate)
    }

    func testARecordWhoseAnswerWasLostIsSentAgain() async throws {
        let store = FakeStore()
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        let ids = try await coordinator.pending()

        let sendsAgain = await coordinator.failed(ids[0], code: .serverResponseLost)

        XCTAssertTrue(sendsAgain)
        let settled = await coordinator.settled
        XCTAssertEqual(settled, .upToDate)
        let stillPending = try await coordinator.pending()
        XCTAssertEqual(stillPending, ids)
    }

    func testAnotherAccountSigningInStopsSyncEvenWhenThatCannotBeSaved() async throws {
        let store = FakeStore()
        try await store.setAccountUser("me")
        await store.queue(page("p1", title: "Groceries"), storeName: "page:p1")
        let coordinator = SyncCoordinator(store: store, zone: workspaceZone)
        await store.failHolding()

        _ = try? await coordinator.accountChanged(.signIn(currentUser: CKRecord.ID(recordName: "someone-else")))

        let paused = await coordinator.paused
        XCTAssertEqual(paused, .accountChanged)
        let pending = try await coordinator.pending()
        XCTAssertEqual(pending, [])
    }
}
