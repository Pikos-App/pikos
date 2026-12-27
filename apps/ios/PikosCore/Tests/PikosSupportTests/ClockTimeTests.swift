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
            ClockTime.range(start: start, end: "2026-03-08T03:15:00", locale: twelveHour), "2:30–3:15am")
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

    func testAnHourLineHasItsPeriodAndNoMinutes() {
        let labels = [0, 9, 11, 12, 15, 24].map { ClockTime.hourLabel($0, locale: twelveHour) }
        XCTAssertEqual(labels, ["12am", "9am", "11am", "12pm", "3pm", "12am"])
        XCTAssertEqual(
            (0...24).map { ClockTime.hourLabel($0, locale: twentyFourHour) },
            (0...24).map { String(format: "%02d", $0 % 24) })
    }

    func testARangeWritesASharedPeriodOnce() {
        XCTAssertEqual(range("16T09:00", "16T10:30"), "9–10:30am")
        XCTAssertEqual(range("16T13:00", "16T14:30"), "1–2:30pm")
        XCTAssertEqual(range("16T12:00", "16T13:00"), "12–1pm")
        XCTAssertEqual(range("16T00:00", "16T01:00"), "12–1am")
    }

    func testARangeWhoseEndsDifferWritesBothPeriods() {
        XCTAssertEqual(range("16T11:30", "16T13:00"), "11:30am–1pm")
        XCTAssertEqual(range("16T11:00", "16T12:00"), "11am–12pm")
        XCTAssertEqual(range("16T22:00", "17T00:00"), "10pm–12am")
        XCTAssertEqual(range("16T23:00", "17T01:30"), "11pm–1:30am")
    }

    func testARangeWithoutALaterEndIsItsStart() {
        XCTAssertEqual(range("16T01:00", "16T01:00"), "1am")
        XCTAssertEqual(range("16T01:15", nil), "1:15am")
        XCTAssertEqual(range("16T09:00", nil, twentyFourHour), "09:00")
    }

    func testARangeOverTwoMidnightsNamesTheDayOnEachEnd() {
        XCTAssertEqual(range("17T10:00", "19T17:00"), "10am Tue – 5pm Thu")
        XCTAssertEqual(range("16T09:30", "18T14:15"), "9:30am Mon – 2:15pm Wed")
        XCTAssertEqual(range("16T09:00", "18T17:00", twentyFourHour), "09:00 Mon – 17:00 Wed")
        XCTAssertEqual(range("16T22:00", "18T00:00"), "10pm–12am", "ending at midnight doesn't cross it")
    }

    func testATwentyFourHourRangeKeepsTheMinutesOnBothEnds() {
        XCTAssertEqual(range("16T11:00", "16T12:30", twentyFourHour), "11:00–12:30")
        XCTAssertEqual(range("16T00:00", "16T01:00", twentyFourHour), "00:00–01:00")
        XCTAssertEqual(range("16T23:00", "17T01:30", twentyFourHour), "23:00–01:30")
    }

    func testAChipWithoutALaterEndKeepsTheMinutes() {
        let three = "2026-03-16T15:00:00"

        XCTAssertEqual(ClockTime.chip(start: three, end: nil, locale: twelveHour), "3:00pm")
        XCTAssertEqual(ClockTime.chip(start: three, end: three, locale: twelveHour), "3:00pm")
        XCTAssertEqual(ClockTime.chip(start: three, end: "2026-03-16T15:45:00", locale: twelveHour), "3–3:45pm")
        XCTAssertNil(ClockTime.chip(start: "2026-03-16", end: nil, locale: twelveHour))
    }

    /// The range between two times in March 2026, each `dayTHH:mm`.
    private func range(_ start: String, _ end: String?, _ locale: Locale? = nil) -> String? {
        let stamp = { (short: String) in "2026-03-\(short):00" }
        return ClockTime.range(start: stamp(start), end: end.map(stamp), locale: locale ?? twelveHour)
    }
}
