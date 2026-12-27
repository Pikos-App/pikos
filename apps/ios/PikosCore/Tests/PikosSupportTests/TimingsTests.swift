import PikosSupport
import XCTest

final class TimingsTests: XCTestCase {
    func testWaitsAreWrittenOncePerActionAndThenForgotten() {
        var timings = Timings()
        _ = timings.add(.openPage, ms: 41)
        _ = timings.add(.savePage, ms: 12)
        _ = timings.add(.openPage, ms: 38)

        XCTAssertEqual(timings.takeLines(), ["took open page 41 38 ms", "took save page 12 ms"])
        XCTAssertEqual(timings.takeLines(), [])
    }

    func testOnlyTheFirstSlowWaitOfAnActionIsWrittenAsItHappens() {
        var timings = Timings()

        XCTAssertNil(timings.add(.openPage, ms: 100))
        XCTAssertEqual(timings.add(.openPage, ms: 101), "slow: open page 101 ms")
        XCTAssertNil(timings.add(.openPage, ms: 300))
        XCTAssertNil(timings.add(.openPikos, ms: 900))
        XCTAssertEqual(timings.takeLines(), ["took open page 100 101 300 ms", "took open Pikos 900 ms"])
        XCTAssertEqual(timings.add(.openPage, ms: 101), "slow: open page 101 ms")
    }
}
