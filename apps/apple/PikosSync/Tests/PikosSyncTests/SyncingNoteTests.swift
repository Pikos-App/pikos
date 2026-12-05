import XCTest

@testable import PikosSync

@MainActor
final class SyncingNoteTests: XCTestCase {
    private let shownAfter = Duration.milliseconds(50)

    // qa: CLOUD-143:3
    func testASyncRunningPastTheDelayShowsAndHidesWhenItEnds() async throws {
        let note = SyncingNote(shownAfter: shownAfter)

        note.update(.syncing)
        XCTAssertFalse(note.isShown)

        try await Task.sleep(for: .milliseconds(200))
        XCTAssertTrue(note.isShown)

        note.update(.upToDate)
        XCTAssertFalse(note.isShown)
    }

    // qa: CLOUD-143:3
    func testASyncEndingBeforeTheDelayNeverShows() async throws {
        let note = SyncingNote(shownAfter: shownAfter)

        note.update(.syncing)
        note.update(.upToDate)
        try await Task.sleep(for: .milliseconds(200))

        XCTAssertFalse(note.isShown)
    }

    // qa: CLOUD-143:3
    func testAFailureEndsTheNoteAsAFinishedSyncDoes() async throws {
        let note = SyncingNote(shownAfter: shownAfter)

        note.update(.syncing)
        try await Task.sleep(for: .milliseconds(200))
        note.update(.failed("The network went away"))

        XCTAssertFalse(note.isShown)
    }
}
