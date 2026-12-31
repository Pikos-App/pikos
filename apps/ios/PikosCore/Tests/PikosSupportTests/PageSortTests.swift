import XCTest

@testable import PikosSupport

final class PageSortTests: XCTestCase {
    func testAnAllDayPageComesAfterItsDaysTimedPagesAndBeforeTheNextDay() {
        let starts = ["2026-09-21T00:00:00", "2026-09-20", "2026-09-20T12:00:00", "2026-09-20T23:59:00"]

        let inOrder = starts.sorted { PageSort.instant(of: $0) < PageSort.instant(of: $1) }

        XCTAssertEqual(
            inOrder, ["2026-09-20T12:00:00", "2026-09-20T23:59:00", "2026-09-20", "2026-09-21T00:00:00"])
    }
}
