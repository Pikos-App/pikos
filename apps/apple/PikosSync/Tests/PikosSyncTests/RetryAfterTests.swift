import XCTest

@testable import PikosSync

final class RetryAfterTests: XCTestCase {
    private let start = ContinuousClock.now

    func testABusyICloudHoldsFetchesUntilTheTimeItGave() {
        var wait = RetryAfter()

        wait.failed(with: .retrying(after: 300), at: start)

        XCTAssertTrue(wait.isWaiting(at: start + .seconds(299)))
        XCTAssertFalse(wait.isWaiting(at: start + .seconds(300)))
    }

    func testAFailureWithNoTimeGivenHoldsNothing() {
        var wait = RetryAfter()

        wait.failed(with: .retrying(after: nil), at: start)
        wait.failed(with: .failed("offline"), at: start)

        XCTAssertFalse(wait.isWaiting(at: start))
    }

    func testASoonerTimeDoesNotShortenAWaitAlreadyGiven() {
        var wait = RetryAfter()

        wait.failed(with: .retrying(after: 300), at: start)
        wait.failed(with: .retrying(after: 10), at: start + .seconds(1))

        XCTAssertTrue(wait.isWaiting(at: start + .seconds(60)))
    }
}
