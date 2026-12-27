import CloudKit
import XCTest

@testable import PikosSync

/// iCloud and Apple's sync engine as one account sees them: it can fill up, and signing out drops
/// whatever the engine had queued.
private actor StandInICloud {
    private let store: FakeStore
    private let coordinator: SyncCoordinator
    private let user = CKRecord.ID(recordName: "_alex")
    private var isFull = false
    private var isSignedOut = false
    private(set) var records: [String: CKRecord] = [:]

    init(store: FakeStore, coordinator: SyncCoordinator) {
        self.store = store
        self.coordinator = coordinator
    }

    func fill(_ isFull: Bool = true) { self.isFull = isFull }

    func signIn() async throws {
        isSignedOut = false
        _ = try await coordinator.accountChanged(.signIn(currentUser: user))
    }

    func signOut() async throws -> SyncStatus? {
        isSignedOut = true
        return try await coordinator.accountChanged(.signOut(previousUser: user))
    }

    func sendLocalChanges() async throws {
        try await send(retryingFull: false)
    }

    func sendAfterAFetch() async throws {
        try await send(retryingFull: true)
    }

    private func send(retryingFull: Bool) async throws {
        let ids = try await coordinator.pending(retryingFull: retryingFull)
        guard await coordinator.hasNewChanges(ids, retryingFull: retryingFull) else { return }

        for id in ids {
            guard let record = try await coordinator.record(for: id) else { continue }

            if isSignedOut {
                _ = await coordinator.failed(id, code: .notAuthenticated)
            } else if isFull {
                _ = await coordinator.failed(id, code: .quotaExceeded)
            } else {
                records[id.recordName] = record
                await store.unqueue(id.recordName)
                _ = try await coordinator.saved([record])
            }
        }
    }
}

final class ICloudTroubleTests: XCTestCase {
    private let store = FakeStore()
    private lazy var coordinator = SyncCoordinator(store: store, zone: workspaceZone)
    private lazy var iCloud = StandInICloud(store: store, coordinator: coordinator)

    private let everything: Set<String> = ["page:p1", "asset:harbour.png", "page:p2"]

    /// A page written, a photo added and another page ticked.
    private func makeChanges() async {
        await store.queue(page("p1", title: "Lisbon"), storeName: "page:p1")
        let photo = SyncRecord(
            name: "asset:harbour.png",
            fields: ["born": .text("0001"), "file": .text("/tmp/harbour.png")])
        await store.queue(photo, storeName: photo.name)
        let ticked = SyncRecord(name: "page:p2", fields: ["status_0": .text("done"), "status_at": .text("0002")])
        await store.queue(ticked, storeName: ticked.name)
    }

    private func assertEverythingArrived(file: StaticString = #filePath, line: UInt = #line) async {
        let records = await iCloud.records
        XCTAssertEqual(Set(records.keys), everything, file: file, line: line)
        XCTAssertEqual(records["page:p1"]?.encryptedValues["title_0"] as? String, "Lisbon", file: file, line: line)
        XCTAssertNotNil(records["asset:harbour.png"]?["file"] as? CKAsset, file: file, line: line)
        XCTAssertEqual(records["page:p2"]?.encryptedValues["status_0"] as? String, "done", file: file, line: line)
        let waiting = await store.pending
        XCTAssertEqual(waiting, [], file: file, line: line)
        let settled = await coordinator.settled
        XCTAssertEqual(settled, .upToDate, file: file, line: line)
    }

    // qa: CLOUD-139:2
    func testChangesMadeWhileICloudIsFullAllGoAtTheNextFetchOnceThereIsRoom() async throws {
        try await iCloud.signIn()
        await iCloud.fill()
        await makeChanges()
        try await iCloud.sendLocalChanges()

        let whileFull = await coordinator.settled
        XCTAssertEqual(whileFull, .storageFull)
        let arrivedWhileFull = await iCloud.records
        XCTAssertTrue(arrivedWhileFull.isEmpty)

        await iCloud.fill(false)
        try await iCloud.sendAfterAFetch()

        await assertEverythingArrived()
    }

    // qa: CLOUD-155:2
    func testChangesMadeWhileSignedOutAllGoOnceTheSamePersonSignsBackIn() async throws {
        try await iCloud.signIn()
        let atSignOut = try await iCloud.signOut()
        XCTAssertEqual(atSignOut, .noAccount)
        await makeChanges()
        try await iCloud.sendLocalChanges()

        let whileSignedOut = await coordinator.settled
        XCTAssertEqual(whileSignedOut, .noAccount, "a send or fetch ending never says up to date")

        try await iCloud.signIn()
        try await iCloud.sendLocalChanges()

        await assertEverythingArrived()
    }

    // qa: CLOUD-155:2
    func testSigningOutOfAFullICloudAsksForTheSignInAndEverythingGoesOnceBothAreFixed() async throws {
        try await iCloud.signIn()
        await iCloud.fill()
        await makeChanges()
        try await iCloud.sendLocalChanges()
        _ = try await iCloud.signOut()

        let whileSignedOut = await coordinator.settled
        XCTAssertEqual(whileSignedOut, .noAccount)

        try await iCloud.signIn()
        let backAndStillFull = await coordinator.settled
        XCTAssertEqual(backAndStillFull, .storageFull)

        await iCloud.fill(false)
        try await iCloud.sendAfterAFetch()

        await assertEverythingArrived()
    }

    // qa: CLOUD-148:2
    func testAChangeSentWhileTheAccountIsBeingSetUpWaitsRatherThanBeingRefusedForGood() async throws {
        await makeChanges()
        let ids = try await coordinator.pending()

        let goesAgain = await coordinator.failed(ids[0], code: .accountTemporarilyUnavailable)
        let status = await coordinator.settled
        let waiting = try await coordinator.pending()

        XCTAssertTrue(goesAgain)
        XCTAssertEqual(status, .accountSettingUp)
        XCTAssertEqual(waiting, ids)
    }
}
