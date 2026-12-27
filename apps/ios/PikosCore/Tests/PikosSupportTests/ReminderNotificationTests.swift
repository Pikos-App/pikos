import XCTest

@testable import PikosSupport

final class ReminderNotificationTests: XCTestCase {
    private let london = TimeZone(identifier: "Europe/London")!

    private func calendar(locale: String = "en_GB") -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = london
        calendar.locale = Locale(identifier: locale)
        return calendar
    }

    func testComponentsCarryEveryFieldAndAGregorianCalendar() {
        let components = ReminderNotification.fireComponents(
            "2026-05-27T13:30:05", pinnedTo: london)
        XCTAssertEqual(components?.year, 2026)
        XCTAssertEqual(components?.month, 5)
        XCTAssertEqual(components?.day, 27)
        XCTAssertEqual(components?.hour, 13)
        XCTAssertEqual(components?.minute, 30)
        XCTAssertEqual(components?.second, 5)
        XCTAssertEqual(components?.calendar?.identifier, .gregorian)
        XCTAssertEqual(components?.timeZone, london)
    }

    /// A device on the Buddhist calendar would resolve "2026" as a year 543 years
    /// away. Read through `DateComponents.date`, which resolves against the
    /// components' own calendar like `UNCalendarNotificationTrigger`;
    /// `Calendar.date(from:)` ignores the calendar it is handed.
    func testComponentsNameOneInstantWithNoDeviceCalendarInvolved() throws {
        let components = try XCTUnwrap(
            ReminderNotification.fireComponents("2026-05-27T13:30:00", pinnedTo: london))
        XCTAssertEqual(components.date, Date(timeIntervalSince1970: 1_779_885_000))
    }

    func testMalformedWallClocksAreRefused() {
        XCTAssertNil(ReminderNotification.fireComponents("2026-05-27", pinnedTo: nil))
        XCTAssertNil(ReminderNotification.fireComponents("2026-13-01T09:00:00", pinnedTo: nil))
        XCTAssertNil(ReminderNotification.fireComponents("2026-05-27T25:00:00", pinnedTo: nil))
        XCTAssertNil(ReminderNotification.fireComponents("not a clock", pinnedTo: nil))
    }

    func testTheBodyIsRelativeToTheDayTheReminderFires() {
        let calendar = calendar()
        XCTAssertEqual(
            ReminderNotification.body(
                scheduledStart: "2026-05-27T15:00:00", fireAt: "2026-05-27T14:30:00",
                calendar: calendar),
            "Today at 15:00")
        XCTAssertEqual(
            ReminderNotification.body(
                scheduledStart: "2026-05-28T09:00:00", fireAt: "2026-05-27T09:00:00",
                calendar: calendar),
            "Tomorrow at 09:00")
        XCTAssertEqual(
            ReminderNotification.body(
                scheduledStart: "2026-05-30T09:00:00", fireAt: "2026-05-27T09:00:00",
                calendar: calendar),
            "Saturday at 09:00")
        XCTAssertEqual(
            ReminderNotification.body(
                scheduledStart: "2026-06-10T09:00:00", fireAt: "2026-05-27T09:00:00",
                calendar: calendar),
            "Wed 10 Jun at 09:00")
    }

    func testTheTimeFollowsA12HourDevice() {
        XCTAssertEqual(
            ReminderNotification.body(
                scheduledStart: "2026-05-27T15:00:00", fireAt: "2026-05-27T14:30:00",
                calendar: calendar(locale: "en_US")),
            "Today at 3:00pm")
    }

    func testAnAllDayPageSaysSoInsteadOfATime() {
        XCTAssertEqual(
            ReminderNotification.body(
                scheduledStart: "2026-05-28", fireAt: "2026-05-27T09:00:00", calendar: calendar()),
            "Tomorrow, all day")
    }

    /// Clocks in New York change on March 8 and November 1, 2026.
    func testAReminderRingsAtItsTimeOnEachSideOfAClockChange() throws {
        let newYork = TimeZone(identifier: "America/New_York")!
        let offsets = [
            "2026-03-07": -5, "2026-03-08": -4, "2026-03-09": -4,
            "2026-10-31": -4, "2026-11-01": -5, "2026-11-02": -5,
        ]

        for (day, hoursFromUTC) in offsets {
            let components = try XCTUnwrap(
                ReminderNotification.fireComponents("\(day)T09:00:00", pinnedTo: newYork))
            let nineInUTC = try XCTUnwrap(StorageTimestamp.utc("\(day)T09:00:00Z"))
            XCTAssertEqual(components.date, nineInUTC.addingTimeInterval(Double(-hoursFromUTC) * 3600), day)
        }
    }

    /// Clocks in Beirut skip midnight on March 29, 2026.
    func testTomorrowIsTomorrowFromADayWithNoMidnight() {
        var beirut = calendar()
        beirut.timeZone = TimeZone(identifier: "Asia/Beirut")!

        XCTAssertEqual(
            ReminderNotification.body(
                scheduledStart: "2026-03-30T09:00:00", fireAt: "2026-03-29T21:00:00", calendar: beirut),
            "Tomorrow at 09:00")
    }
}
