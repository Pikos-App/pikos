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

    func testAPinchGoesOneStepAndStopsAtEitherEndOfTheSpansOffered() {
        let phone: [CalendarSpan] = [.day, .threeDays, .month]
        XCTAssertEqual(CalendarSpan.month.pinched(in: phone, toFewerDays: true), .threeDays)
        XCTAssertEqual(CalendarSpan.threeDays.pinched(in: phone, toFewerDays: true), .day)
        XCTAssertNil(CalendarSpan.day.pinched(in: phone, toFewerDays: true))

        XCTAssertEqual(CalendarSpan.day.pinched(in: phone, toFewerDays: false), .threeDays)
        XCTAssertEqual(CalendarSpan.threeDays.pinched(in: phone, toFewerDays: false), .month)
        XCTAssertNil(CalendarSpan.month.pinched(in: phone, toFewerDays: false))
        XCTAssertEqual(CalendarSpan.threeDays.pinched(in: CalendarSpan.allCases, toFewerDays: false), .week)
    }

    func testThreeDaysOpenWithThePinchedDayInTheColumnUnderTheFingers() {
        let expected = [0.0: 0, 0.32: 0, 0.5: -1, 0.7: -2, 1.0: -2]
        for (fraction, offset) in expected {
            XCTAssertEqual(
                CalendarSpan.threeDays.anchor(placing: today, at: fraction, calendar: .current), day(offset),
                "\(fraction) across")
        }

        XCTAssertEqual(CalendarSpan.day.anchor(placing: today, at: 0.9, calendar: .current), today)
        XCTAssertEqual(CalendarSpan.month.anchor(placing: today, at: 0.9, calendar: .current), today)
    }
}
