import XCTest

@testable import PikosSupport

final class ClockTimeTests: XCTestCase {
    private let twelveHour = Locale(identifier: "en_US")
    private let twentyFourHour = Locale(identifier: "en_GB")

    func testMinutesAlwaysAndTheWholePeriodInLowercase() {
        XCTAssertEqual(ClockTime.string(hour: 15, minute: 0, locale: twelveHour), "3:00pm")
        XCTAssertEqual(ClockTime.string(hour: 8, minute: 5, locale: twelveHour), "8:05am")
    }

    func testMidnightAndNoonAreTwelve() {
        XCTAssertEqual(ClockTime.string(hour: 0, minute: 30, locale: twelveHour), "12:30am")
        XCTAssertEqual(ClockTime.string(hour: 12, minute: 0, locale: twelveHour), "12:00pm")
    }

    func testATwentyFourHourDeviceHasNoPeriod() {
        XCTAssertEqual(ClockTime.string(hour: 15, minute: 0, locale: twentyFourHour), "15:00")
        XCTAssertEqual(ClockTime.string(hour: 8, minute: 5, locale: twentyFourHour), "08:05")
        XCTAssertEqual(ClockTime.string(hour: 0, minute: 30, locale: twentyFourHour), "00:30")
    }

    func testAnInstantIsReadInTheCalendarsZone() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Los_Angeles")!
        let epoch = Date(timeIntervalSince1970: 0)
        XCTAssertEqual(ClockTime.string(epoch, calendar: calendar, locale: twelveHour), "4:00pm")
        XCTAssertEqual(ClockTime.string(epoch, calendar: calendar, locale: twentyFourHour), "16:00")
    }

    func testAStoredTimeReadsAsWrittenEvenInAnHourTheClocksSkip() {
        let start = "2026-03-08T02:30:00"

        XCTAssertEqual(ClockTime.string(of: start, locale: twelveHour), "2:30am")
        XCTAssertEqual(
            ClockTime.range(start: start, end: "2026-03-08T03:15:00", locale: twelveHour), "2:30am – 3:15am")
        XCTAssertEqual(ClockTime.range(start: start, end: start, locale: twelveHour), "2:30am")
        XCTAssertNil(ClockTime.string(of: "2026-03-08", locale: twelveHour))
        XCTAssertNil(ClockTime.string(of: "2026-03-08T99:00:00", locale: twelveHour))
    }

    func testTimesAreInTheReadersDigits() {
        let arabicDigits = Locale(identifier: "en_SA@numbers=arab")

        XCTAssertEqual(ClockTime.string(hour: 15, minute: 5, locale: arabicDigits), "٣:٠٥pm")
        XCTAssertEqual(DayLabel.number("2026-12-07", locale: arabicDigits), "٧")
        XCTAssertEqual(DayLabel.number("2026-12-07", locale: twelveHour), "7")
    }

    func testEveryHourOfTheGridHasItsOwnLabel() {
        XCTAssertEqual(
            (0..<24).map { ClockTime.hourLabel($0, locale: twentyFourHour) },
            (0..<24).map { String(format: "%02d", $0) })
        XCTAssertTrue(ClockTime.hourLabel(3, locale: twelveHour).hasPrefix("3"))
        XCTAssertEqual(
            ClockTime.hourLabel(24, locale: twelveHour), ClockTime.hourLabel(0, locale: twelveHour))
    }
}
