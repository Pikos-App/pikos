import XCTest

@testable import PikosSupport

/// A phone whose Language & Region calendar isn't the Gregorian one.
final class DeviceCalendarTests: XCTestCase {
    private static func calendar(_ identifier: Calendar.Identifier) -> Calendar {
        var calendar = Calendar(identifier: identifier)
        calendar.timeZone = TimeZone(identifier: "Asia/Jerusalem")!
        calendar.locale = Locale(identifier: "en_US")
        return calendar
    }

    private let gregorian = calendar(.gregorian)
    private let deviceCalendars = [
        calendar(.buddhist), calendar(.hebrew), calendar(.islamicUmmAlQura),
    ]

    /// A Saturday: 2 Tevet in the Hebrew calendar, 3 Rajab in the Islamic one.
    private let day = "2026-12-12"

    private func noon(_ day: String) throws -> Date {
        try XCTUnwrap(DayLabel.date(from: day, in: gregorian))
    }

    func testStoredDaysAndWhenChoicesAreTheSameDays() throws {
        let now = try noon(day)

        for device in deviceCalendars {
            let name = "\(device.identifier)"
            XCTAssertEqual(DayLabel.today(device, now: now), day, name)
            XCTAssertEqual(DayLabel.date(from: day, in: device), now, name)
            XCTAssertEqual(WhenChoice.tomorrow.day(from: now, calendar: device), "2026-12-13", name)
            XCTAssertEqual(WhenChoice.thisWeekend.day(from: now, calendar: device), "2026-12-12", name)
            XCTAssertEqual(WhenChoice.nextWeek.day(from: now, calendar: device), "2026-12-14", name)
        }
    }

    func testEveryCalendarSpanShowsTheGregorianDaysItsNumbersName() throws {
        let anchor = try noon(day)

        for device in deviceCalendars {
            let laidOut = device.withGregorianMonths
            for span in CalendarSpan.allCases {
                XCTAssertEqual(
                    span.days(anchoredOn: anchor, calendar: laidOut),
                    span.days(anchoredOn: anchor, calendar: gregorian), "\(device.identifier) \(span.label)")
            }

            let monthOn = CalendarSpan.month.step(anchor, by: 1, calendar: laidOut)
            XCTAssertEqual(DayLabel.today(device, now: monthOn), "2027-01-12", "\(device.identifier)")
        }
    }

    func testRepeatsAreNamedAndCountedFromTheGregorianDay() throws {
        let start = try noon(day)
        let expected = RepeatAnchor(start, calendar: gregorian)
        XCTAssertTrue(expected.dayOfMonthLabel.contains("12"), expected.dayOfMonthLabel)
        XCTAssertTrue(expected.dayOfYearLabel.contains("12"), expected.dayOfYearLabel)

        for device in deviceCalendars {
            let anchor = RepeatAnchor(start, calendar: device)
            let name = "\(device.identifier)"
            XCTAssertEqual(anchor.weekday, 5, name)
            XCTAssertEqual(anchor.weekOfMonth, 2, name)
            XCTAssertEqual(anchor.dayOfMonthLabel, expected.dayOfMonthLabel, name)
            XCTAssertEqual(anchor.dayOfYearLabel, expected.dayOfYearLabel, name)
        }
    }

    func testARepeatOnTheMonthsLastWeekdayIsTheGregorianMonthsLast() throws {
        let lastSaturday = try noon("2026-12-26")

        for device in deviceCalendars {
            XCTAssertEqual(RepeatAnchor(lastSaturday, calendar: device).weekOfMonth, -1, "\(device.identifier)")
        }
    }

    func testAListNamesTheDayTheCalendarNumbers() {
        for device in deviceCalendars {
            XCTAssertEqual(
                DayLabel.short(day, calendar: device), DayLabel.short(day, calendar: gregorian),
                "\(device.identifier)")
        }
    }

    func testABuddhistYearStaysTheReadersOwn() throws {
        let year = try noon(day).formatted(.gregorianDay(in: Self.calendar(.buddhist)).year())

        XCTAssertTrue(year.contains("2569"), year)
    }
}
