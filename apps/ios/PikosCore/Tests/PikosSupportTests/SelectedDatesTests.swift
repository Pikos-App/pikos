import PikosSupport
import XCTest

final class SelectedDatesTests: XCTestCase {
    // qa: IOS-124:2
    func testTheNoticeSaysHowManyPagesChangedWithOnePageInTheSingular() {
        XCTAssertEqual(SelectedDates.notice(changed: 1, leftAlone: 0, toADay: true), "Scheduled 1 page")
        XCTAssertEqual(SelectedDates.notice(changed: 2, leftAlone: 0, toADay: true), "Scheduled 2 pages")
        XCTAssertEqual(SelectedDates.notice(changed: 1, leftAlone: 0, toADay: false), "Cleared the date")
        XCTAssertEqual(SelectedDates.notice(changed: 2, leftAlone: 0, toADay: false), "Cleared 2 dates")
    }

    func testPagesLeftAloneAreCountedAfterTheRest() {
        XCTAssertEqual(
            SelectedDates.notice(changed: 1, leftAlone: 2, toADay: true),
            "Scheduled 1 page (2 repeating or from a calendar, left alone)")
    }
}
