import XCTest

@testable import PikosSync

final class SyncProgressTests: XCTestCase {
    // qa: CLOUD-146:4
    func testABigSendCountsTowardTheMostThatWaitedUntilTheQueueEmpties() {
        var progress = SyncProgress()

        progress.update(.syncing(), toSend: 4000)
        XCTAssertEqual(progress.text, "Syncing 0%")

        progress.update(.syncing(), toSend: 3600)
        XCTAssertEqual(progress.text, "Syncing 10%")

        progress.update(.upToDate, toSend: 3000)
        progress.update(.syncing(), toSend: 1000)
        XCTAssertEqual(progress.text, "Syncing 75%")
        XCTAssertEqual(progress.sentPercent, 75)

        progress.update(.upToDate, toSend: 0)
        progress.update(.syncing(), toSend: 3)
        XCTAssertFalse(progress.isCounted)
        XCTAssertNil(progress.sentPercent)
    }

    // qa: CLOUD-146:4
    func testABigFetchHasNoTotalSoItSaysSyncingUntilThereIsASendToMeasure() {
        var progress = SyncProgress()

        progress.update(.syncing(received: 1200), toSend: 0)
        XCTAssertEqual(progress.text, "Syncing…")

        progress.update(.syncing(received: 1200), toSend: 500)
        XCTAssertEqual(progress.text, "Syncing 0%")
    }

    func testAnEverydaySyncSaysNothing() {
        var progress = SyncProgress()

        progress.update(.syncing(received: 12), toSend: 40)

        XCTAssertEqual(progress.text, "")
        XCTAssertFalse(progress.isCounted)
    }

    func testABigSendStillCountsDuringACatchUp() {
        var progress = SyncProgress()

        progress.update(.syncing(), toSend: 4000, isCatchingUp: true)

        XCTAssertEqual(progress.text, "Syncing 0%")
    }
}
