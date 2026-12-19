import XCTest

@testable import PikosSync

@MainActor
final class SyncingNoteTests: XCTestCase {
    private let shownAfter = Duration.milliseconds(50)

    // qa: CLOUD-143:3
    func testABigSyncRunningPastTheDelayShowsAndHidesWhenItEnds() async throws {
        let note = SyncingNote(shownAfter: shownAfter)

        note.update(.syncing(), toSend: 400)
        XCTAssertFalse(note.isShown)

        try await Task.sleep(for: .milliseconds(200))
        XCTAssertTrue(note.isShown)

        note.update(.upToDate, toSend: 0)
        XCTAssertFalse(note.isShown)
    }

    // qa: CLOUD-143:3
    func testASyncEndingBeforeTheDelayNeverShows() async throws {
        let note = SyncingNote(shownAfter: shownAfter)

        note.update(.syncing(), toSend: 400)
        note.update(.upToDate, toSend: 0)
        try await Task.sleep(for: .milliseconds(200))

        XCTAssertFalse(note.isShown)
    }

    // qa: CLOUD-143:3
    func testAFailureEndsTheNoteAsAFinishedSyncDoes() async throws {
        let note = SyncingNote(shownAfter: shownAfter)

        note.update(.syncing(), toSend: 400)
        try await Task.sleep(for: .milliseconds(200))
        note.update(.failed("The network went away"), toSend: 0)

        XCTAssertFalse(note.isShown)
    }

    // qa: CLOUD-146:4
    func testABatchArrivingMidSyncKeepsTheNoteUpAndRecountsIt() async throws {
        let note = SyncingNote(shownAfter: shownAfter)

        note.update(.syncing(), toSend: 4000)
        try await Task.sleep(for: .milliseconds(200))
        note.update(.syncing(), toSend: 3600)

        XCTAssertTrue(note.isShown)
        XCTAssertEqual(note.progress.text, "Syncing 10%")
    }

    func testAnEverydaySyncRunningLongShowsNothing() async throws {
        let note = SyncingNote(shownAfter: shownAfter)

        note.update(.syncing(received: 12), toSend: 3)
        try await Task.sleep(for: .milliseconds(200))

        XCTAssertFalse(note.isShown)
    }

    // qa: CLOUD-149:3
    func testACatchUpBringingLittleShowsUntilItsFetchEndsNotItsFirstSend() async throws {
        let note = SyncingNote(shownAfter: shownAfter)

        note.update(.syncing(), toSend: 0, isCatchingUp: true)
        note.update(.upToDate, toSend: 0, isCatchingUp: true)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertTrue(note.isShown)
        XCTAssertEqual(note.progress.text, "Syncing…")

        note.update(.upToDate, toSend: 0)
        XCTAssertFalse(note.isShown)
    }

    func testACatchUpThatFailsOrIsSwitchedOffShowsNothing() async throws {
        for ended in [SyncStatus.failed("The network went away"), nil] {
            let note = SyncingNote(shownAfter: shownAfter)

            note.update(.syncing(), toSend: 0, isCatchingUp: true)
            try await Task.sleep(for: .milliseconds(200))
            note.update(ended, toSend: 0, isCatchingUp: true)

            XCTAssertFalse(note.isShown)
        }
    }
}
