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

    private func turn(from lastSeen: Date, to now: Date) -> DayTurn? {
        DayTurn(from: lastSeen, in: calendar.timeZone, to: now, calendar: calendar)
    }

    func testTheDayTurnsAtMidnightAndNotBefore() {
        XCTAssertNil(turn(from: date(11, 0), to: date(11, 23, 59)))
        XCTAssertNotNil(turn(from: date(11, 23, 59), to: date(12)))
    }

    func testACalendarShowingTheOldTodayMoves() throws {
        let turn = try XCTUnwrap(turn(from: date(11, 22), to: date(14, 8)))

        XCTAssertTrue(turn.movesCalendar(on: date(11), showing: .day))
        XCTAssertTrue(turn.movesCalendar(on: date(10), showing: .threeDays))
    }

    func testACalendarTurnedToAnotherDayStays() throws {
        let turn = try XCTUnwrap(turn(from: date(11, 22), to: date(12, 8)))

        XCTAssertFalse(turn.movesCalendar(on: date(10), showing: .day))
        XCTAssertFalse(turn.movesCalendar(on: date(12), showing: .threeDays))
        XCTAssertEqual(turn.carried(date(10)), date(10))
    }

    private func landing(in zone: String) -> Calendar {
        var landed = calendar
        landed.timeZone = TimeZone(identifier: zone)!
        return landed
    }

    /// 22:00 on the 11th in New York is already the 12th in Tokyo.
    func testACalendarOnTodayFollowsAFlightIntoTomorrow() throws {
        let tokyo = landing(in: "Asia/Tokyo")
        let turn = try XCTUnwrap(
            DayTurn(from: date(11, 22), in: calendar.timeZone, to: date(11, 22, 5), calendar: tokyo))

        XCTAssertTrue(turn.movesCalendar(on: date(11, 9), showing: .day))
    }

    func testACalendarOnAnotherDayKeepsThatDayAcrossAFlight() throws {
        for zone in ["Asia/Tokyo", "Pacific/Honolulu"] {
            let landed = landing(in: zone)
            let turn = try XCTUnwrap(
                DayTurn(from: date(11, 12), in: calendar.timeZone, to: date(11, 12, 5), calendar: landed))

            for hour in [0, 12, 23] {
                XCTAssertFalse(turn.movesCalendar(on: date(20, hour), showing: .day), zone)
                XCTAssertEqual(
                    DayLabel.today(landed, now: turn.carried(date(20, hour))), "2026-12-20", "\(zone) \(hour)")
            }
        }
    }
}
