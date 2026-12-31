import PikosCore
import PikosSupport
import XCTest

final class UpNextDayTests: XCTestCase {
    private func entry(_ title: String, _ start: String, to end: String? = nil, status: PageStatus = .open) -> CalendarEntry {
        CalendarEntry(
            pageId: title, key: title, title: title, status: status.rawValue, priority: 0,
            folderId: nil, tags: [], createdAt: "2026-12-01T09:00:00.000Z", scheduledStart: start, scheduledEnd: end,
            isVirtual: false, originalDate: nil, isRecurring: false, isSyncedOrigin: false, ruleId: nil,
            scheduleLocked: false, subtitle: nil, pageScheduledStart: start, pageScheduledEnd: nil)
    }

    private func today(_ entries: [CalendarEntry], at minute: Int) -> UpNextDay {
        UpNextDay(entries: entries, today: "2026-12-14", nowMinute: minute)
    }

    // qa: IOS-297
    func testAPageRunningIntoTodayOrPastMidnightIsStillOn() {
        let intoToday = today([entry("Night bus", "2026-12-13T23:00:00", to: "2026-12-14T09:00:00")], at: 8 * 60)
        XCTAssertEqual(intoToday.remaining.map(\.title), ["Night bus"])
        XCTAssertEqual(intoToday.firstStart, 0, "it began before today, not at eleven tonight")

        let pastMidnight = today([entry("Party", "2026-12-14T22:00:00", to: "2026-12-15T02:00:00")], at: 23 * 60)
        XCTAssertEqual(pastMidnight.remaining.map(\.title), ["Party"])
    }

    func testATimedPageIsLeftUntilItEndsOrAQuarterHourAfterItsStart() {
        let entries = [
            entry("Review", "2026-12-14T10:00:00", to: "2026-12-14T11:00:00"), entry("Call", "2026-12-14T10:30:00"),
            entry("Lunch", "2026-12-14T12:00:00", status: .done),
        ]

        XCTAssertEqual(today(entries, at: 10 * 60 + 44).remaining.map(\.title), ["Review", "Call"])
        XCTAssertEqual(today(entries, at: 10 * 60 + 45).remaining.map(\.title), ["Review"])
        XCTAssertEqual(today(entries, at: 11 * 60).remaining.map(\.title), [])
        XCTAssertEqual(today(entries, at: 11 * 60).timed.count, 3, "each still has its block")
    }

    func testAllDayPagesCountOnEveryDayTheyCoverUntilDone() {
        let day = today(
            [
                entry("Trip", "2026-12-12", to: "2026-12-16"), entry("Pay rent", "2026-12-14"),
                entry("Post the form", "2026-12-14", status: .done), entry("Yesterday's", "2026-12-13"),
            ], at: 0)

        XCTAssertEqual(day.openAllDayCount, 2)
        XCTAssertTrue(day.hasAnything)
        XCTAssertFalse(today([entry("Tomorrow's", "2026-12-15")], at: 0).hasAnything)
    }

    func testNextIsTheFirstOpenPageAfterToday() {
        let day = today(
            [
                entry("Later", "2026-12-16"), entry("Finished", "2026-12-15", status: .done),
                entry("Sooner", "2026-12-15T09:00:00"), entry("Today's", "2026-12-14"),
            ], at: 0)

        XCTAssertEqual(day.next?.title, "Sooner")
    }
}
