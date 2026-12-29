import XCTest

@testable import PikosSupport

final class RowDateTests: XCTestCase {
    private let american = Locale(identifier: "en_US")

    private func calendar(_ zone: String, _ identifier: Calendar.Identifier = .gregorian) -> Calendar {
        var calendar = Calendar(identifier: identifier)
        calendar.timeZone = TimeZone(identifier: zone)!
        return calendar
    }

    private func text(
        _ start: String, end: String? = nil, today: String, in calendar: Calendar
    ) throws -> String {
        let now = try XCTUnwrap(StorageTimestamp.wallClock(today, in: calendar))
        return RowDate(start: start, end: end, calendar: calendar).text(today: now, locale: american)
    }

    func testTheDaysAroundTodayAreWords() throws {
        for identifier in [Calendar.Identifier.gregorian, .buddhist, .japanese, .hebrew] {
            let calendar = calendar("America/New_York", identifier)
            let today = "2026-12-14T23:30:00"

            XCTAssertEqual(try text("2026-12-14", today: today, in: calendar), "Today")
            XCTAssertEqual(try text("2026-12-14T15:00:00", today: today, in: calendar), "3:00pm")
            XCTAssertEqual(try text("2026-12-15", today: today, in: calendar), "Tomorrow")
            XCTAssertEqual(try text("2026-12-15T09:00:00", today: today, in: calendar), "Tomorrow 9:00am")
            XCTAssertEqual(try text("2026-12-13T09:00:00", today: today, in: calendar), "Yesterday 9:00am")
        }
    }

    func testAFurtherDayIsADateWithItsYearOnlyWhenItIsAnother() throws {
        let calendar = calendar("America/New_York")

        XCTAssertFalse(try text("2026-12-20", today: "2026-12-14", in: calendar).contains("2026"))
        XCTAssertTrue(try text("2027-01-20", today: "2026-12-14", in: calendar).contains("2027"))
        XCTAssertTrue(try text("2026-12-14", end: "2026-12-16", today: "2026-12-14", in: calendar).contains(" – "))
        XCTAssertEqual(try text("soon", today: "2026-12-14", in: calendar), "soon")
    }

    // qa: IOS-252:5
    func testAPageOnNowNamesItsEndWithTheWeekdayOnlyOnAnotherDay() throws {
        let calendar = calendar("America/New_York")
        let now = try XCTUnwrap(StorageTimestamp.wallClock("2026-06-16T23:30:00", in: calendar))
        func until(_ end: String) -> String {
            RowDate(start: "2026-06-16T22:00:00", end: end, calendar: calendar).untilEnd(today: now, locale: american)
        }

        XCTAssertEqual(until("2026-06-16T23:45:00"), "Now, until 11:45pm")
        XCTAssertEqual(until("2026-06-17T01:00:00"), "Now, until Wed 1:00am")
    }

    /// Clocks in Beirut skip midnight on March 29, 2026, so that day starts at 01:00.
    func testADayWithNoMidnightIsReadAndCountedLikeAnyOther() throws {
        let beirut = calendar("Asia/Beirut")

        XCTAssertEqual(try text("2026-03-29", today: "2026-03-29", in: beirut), "Today")
        XCTAssertEqual(try text("2026-03-29", today: "2026-03-28", in: beirut), "Tomorrow")
        XCTAssertEqual(try text("2026-03-30", today: "2026-03-29", in: beirut), "Tomorrow")
        XCTAssertEqual(try text("2026-03-29", today: "2026-03-30", in: beirut), "Yesterday")
    }

    func testATimeInAnHourTheClocksSkipIsShownAsWritten() throws {
        XCTAssertEqual(
            try text("2026-03-08T02:30:00", today: "2026-03-07", in: calendar("America/New_York")),
            "Tomorrow 2:30am")
    }

    func testATimeStaysOnTheClockInEveryZone() throws {
        for zone in ["Asia/Kathmandu", "Australia/Lord_Howe", "Pacific/Kiritimati", "Pacific/Pago_Pago"] {
            XCTAssertEqual(
                try text("2026-12-15T09:00:00", today: "2026-12-14T22:00:00", in: calendar(zone)),
                "Tomorrow 9:00am", zone)
        }
    }
}
