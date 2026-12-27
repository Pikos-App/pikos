import PikosSupport
import XCTest

final class CalendarSpanTests: XCTestCase {
    private let today = Date(timeIntervalSince1970: 1_800_000_000)

    private func day(_ offset: Int) -> Date {
        Calendar.current.date(byAdding: .day, value: offset, to: today)!
    }

    // qa: IOS-97
    func testInThreeDaysAnAddedPageLandsOnTodayWhileTodayIsAColumnAndOnTheFirstColumnOnceItIsNot() {
        let yesterday = day(-1)
        XCTAssertEqual(CalendarSpan.threeDays.addingDay(anchoredOn: yesterday, today: today), today)

        let threeDaysOn = CalendarSpan.threeDays.step(yesterday, by: 1)
        XCTAssertEqual(CalendarSpan.threeDays.addingDay(anchoredOn: threeDaysOn, today: today), day(2))
    }

    func testOneDayAWeekAndAMonthAddToTheDayTheyAreOnEvenWithTodayShowing() {
        for span in [CalendarSpan.day, .week, .month] {
            XCTAssertEqual(span.addingDay(anchoredOn: day(1), today: today), day(1), span.label)
        }
    }

    func testOneDayMovesAWeekAndKeepsTheWeekday() {
        XCTAssertEqual(CalendarSpan.day.step(today, by: 1), day(7))
        XCTAssertEqual(CalendarSpan.day.step(today, by: -1), day(-7))
    }
}
