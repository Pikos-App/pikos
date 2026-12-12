import PikosSupport
import XCTest

final class DayTurnTests: XCTestCase {
    private let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/New_York")!
        return calendar
    }()

    private func date(_ day: Int, _ hour: Int = 0, _ minute: Int = 0) -> Date {
        calendar.date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour, minute: minute))!
    }

    func testTheDayTurnsAtMidnightAndNotBefore() {
        XCTAssertNil(DayTurn(from: date(11, 0), to: date(11, 23, 59), calendar: calendar))
        XCTAssertNotNil(DayTurn(from: date(11, 23, 59), to: date(12), calendar: calendar))
    }

    func testACalendarShowingTheOldTodayMoves() throws {
        let turn = try XCTUnwrap(DayTurn(from: date(11, 22), to: date(14, 8), calendar: calendar))

        XCTAssertTrue(turn.movesCalendar(showing: [date(11)]))
        XCTAssertTrue(turn.movesCalendar(showing: [date(10), date(11), date(12)]))
    }

    func testACalendarTurnedToAnotherDayStays() throws {
        let turn = try XCTUnwrap(DayTurn(from: date(11, 22), to: date(12, 8), calendar: calendar))

        XCTAssertFalse(turn.movesCalendar(showing: [date(10)]))
        XCTAssertFalse(turn.movesCalendar(showing: [date(12), date(13), date(14)]))
    }
}
