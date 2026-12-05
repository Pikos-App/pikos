import XCTest

@testable import PikosSync

final class SyncProgressTests: XCTestCase {
    // qa: CLOUD-146:4
    func testABigSendCountsTowardTheMostThatWaitedUntilTheQueueEmpties() {
        var progress = SyncProgress()

        progress.update(.syncing(), toSend: 4000)
        XCTAssertEqual(progress.text, "Sending 0 of 4,000 changes…")

        progress.update(.syncing(), toSend: 3600)
        XCTAssertEqual(progress.text, "Sending 400 of 4,000 changes…")

        progress.update(.upToDate, toSend: 3000)
        progress.update(.syncing(), toSend: 1000)
        XCTAssertEqual(progress.text, "Sending 3,000 of 4,000 changes…")

        progress.update(.upToDate, toSend: 0)
        progress.update(.syncing(), toSend: 3)
        XCTAssertEqual(progress.text, "Syncing…")
    }

    // qa: CLOUD-146:4
    func testABigFetchCountsWhatHasArrived() {
        var progress = SyncProgress()

        progress.update(.syncing(received: 1200), toSend: 0)
        XCTAssertEqual(progress.text, "Received 1,200 changes…")

        progress.update(.syncing(received: 1200), toSend: 500)
        XCTAssertEqual(progress.text, "Sending 0 of 500 changes, 1,200 received…")
    }

    func testAnEverydaySyncStaysQuiet() {
        var progress = SyncProgress()

        progress.update(.syncing(received: 12), toSend: 40)

        XCTAssertEqual(progress.text, "Syncing…")
    }
}
