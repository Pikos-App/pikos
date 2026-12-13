import XCTest

@testable import PikosSync

final class CatchUpTests: XCTestCase {
    private let opened = Date(timeIntervalSinceReferenceDate: 0)

    private func minutes(_ count: Double) -> Date { opened.addingTimeInterval(count * 60) }

    /// Opened and caught up, at minute zero.
    private func caughtUp() -> CatchUp {
        var catchUp = CatchUp()
        catchUp.fetchStarted(isInUse: true, now: opened)
        catchUp.fetchEnded(isInUse: true, now: opened)
        return catchUp
    }

    // qa: CLOUD-149:3
    func testTheFirstFetchSinceTheAppOpenedIsACatchUpUntilItEnds() {
        var catchUp = CatchUp()

        catchUp.fetchStarted(isInUse: true, now: opened)
        XCTAssertTrue(catchUp.isRunning)

        catchUp.fetchEnded(isInUse: true, now: opened)
        XCTAssertFalse(catchUp.isRunning)
    }

    // qa: CLOUD-149:3
    func testComingBackIsACatchUpOnlyAfterAWhileAway() {
        var glanced = caughtUp()
        glanced.appLeft(now: minutes(20))
        glanced.fetchStarted(isInUse: true, now: minutes(21))
        XCTAssertFalse(glanced.isRunning)

        var away = caughtUp()
        away.appLeft(now: minutes(20))
        away.fetchStarted(isInUse: true, now: minutes(25))
        XCTAssertTrue(away.isRunning)
    }

    func testFetchesMadeWhileAwayAreNotCatchUpsAndDoNotCountAsCaughtUp() {
        var catchUp = caughtUp()
        catchUp.appLeft(now: minutes(1))

        for minute in stride(from: 3.0, through: 29, by: 2) {
            catchUp.fetchStarted(isInUse: false, now: minutes(minute))
            XCTAssertFalse(catchUp.isRunning)
            catchUp.fetchEnded(isInUse: false, now: minutes(minute))
        }

        catchUp.fetchStarted(isInUse: true, now: minutes(30))
        XCTAssertTrue(catchUp.isRunning)
    }

    func testATimedFetchInUseIsRoutineUntilTheDeviceSleeps() {
        var catchUp = caughtUp()

        catchUp.fetchStarted(isInUse: true, now: minutes(2))
        XCTAssertFalse(catchUp.isRunning)
        catchUp.fetchEnded(isInUse: true, now: minutes(2))

        catchUp.fetchStarted(isInUse: true, now: minutes(480))
        XCTAssertTrue(catchUp.isRunning)
    }

    func testLeavingBeforeCaughtUpStillOwesTheCatchUp() {
        var catchUp = CatchUp()
        catchUp.fetchStarted(isInUse: true, now: opened)
        catchUp.appLeft(now: opened)
        catchUp.fetchEnded(isInUse: false, now: minutes(1))

        catchUp.fetchStarted(isInUse: true, now: minutes(1))
        XCTAssertTrue(catchUp.isRunning)
    }

    func testACatchUpLastsUntilEveryOverlappingFetchEnds() {
        var catchUp = CatchUp()
        catchUp.fetchStarted(isInUse: true, now: opened)
        catchUp.fetchStarted(isInUse: true, now: opened)

        catchUp.fetchEnded(isInUse: true, now: opened)
        XCTAssertTrue(catchUp.isRunning)

        catchUp.fetchEnded(isInUse: true, now: opened)
        XCTAssertFalse(catchUp.isRunning)
    }
}
