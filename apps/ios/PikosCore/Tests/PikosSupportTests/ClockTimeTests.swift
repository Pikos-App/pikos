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
}
