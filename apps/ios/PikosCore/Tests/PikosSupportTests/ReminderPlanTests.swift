import PikosCore
import UserNotifications
import XCTest

@testable import PikosSupport

final class ReminderPlanTests: XCTestCase {
    private let berlin = TimeZone(identifier: "Europe/Berlin")!
    private let tokyo = TimeZone(identifier: "Asia/Tokyo")!

    override func tearDown() {
        unsetenv("TZ")
        NSTimeZone.resetSystemTimeZone()
        super.tearDown()
    }

    private func movePhone(to zone: TimeZone) {
        setenv("TZ", zone.identifier, 1)
        NSTimeZone.resetSystemTimeZone()
    }

    private func reminder(
        _ key: String, title: String = "Dentist", fireAt: String = "2099-05-27T14:30:00",
        isExplicit: Bool = false, isFloating: Bool = true
    ) -> UpcomingReminder {
        UpcomingReminder(
            key: key, pageId: "page-\(key)", title: title, scheduledStart: "2099-05-27T15:00:00",
            minutesBefore: 30, isExplicit: isExplicit, fireAt: fireAt, isFloating: isFloating)
    }

    /// One a minute, soonest first.
    private func reminders(_ count: Int) -> [UpcomingReminder] {
        (0..<count).map { n in
            reminder(
                String(format: "r%03d", n),
                fireAt: String(format: "2099-05-27T%02d:%02d:00", n / 60, n % 60))
        }
    }

    /// The date iOS would fire on after the phone's zone became `zone`, through the archiving a
    /// request goes through on its way to the system.
    private func fireDate(of request: UNNotificationRequest, in zone: TimeZone) throws -> Date? {
        let data = try NSKeyedArchiver.archivedData(
            withRootObject: XCTUnwrap(request.trigger), requiringSecureCoding: true)
        movePhone(to: zone)
        let trigger = try NSKeyedUnarchiver.unarchivedObject(
            ofClass: UNCalendarNotificationTrigger.self, from: data)
        return trigger?.nextTriggerDate()
    }

    private func instant(_ iso: String) -> Date? { ISO8601DateFormatter().date(from: iso) }

    func testAPagesReminderStaysOnTheClockWhenThePhoneChangesZone() throws {
        movePhone(to: berlin)
        let request = try XCTUnwrap(ReminderPlan([reminder("a")], timeZone: berlin).requests.first)

        XCTAssertEqual(try fireDate(of: request, in: tokyo), instant("2099-05-27T14:30:00+09:00"))
    }

    func testACalendarsReminderStaysAtItsInstantWhenThePhoneChangesZone() throws {
        movePhone(to: berlin)
        let request = try XCTUnwrap(
            ReminderPlan([reminder("a", isFloating: false)], timeZone: berlin).requests.first)

        XCTAssertEqual(try fireDate(of: request, in: tokyo), instant("2099-05-27T14:30:00+02:00"))
    }

    func testOnlyAReminderSetOnThePageComesThroughAFocus() {
        let plan = ReminderPlan([reminder("set", isExplicit: true), reminder("default")])

        XCTAssertEqual(plan.requests.map(\.content.interruptionLevel), [.timeSensitive, .active])
    }

    func testAPlanThatFitsSaysNothingAboutALastOne() {
        XCTAssertEqual(
            ReminderPlan(reminders(ReminderPlan.limit)).requests.map(\.identifier),
            reminders(ReminderPlan.limit).map(\.key))
    }

    func testAPlanCutShortSaysSoWithItsLastReminderAndStaysUnderTheSystemsCap() throws {
        let requests = ReminderPlan(reminders(200)).requests

        XCTAssertLessThanOrEqual(requests.count, 64)
        let notice = try XCTUnwrap(requests.last)
        XCTAssertEqual(notice.identifier, ReminderPlan.lastOneIdentifier)
        XCTAssertEqual(notice.trigger, requests[ReminderPlan.limit - 1].trigger)
        XCTAssertNil(notice.content.userInfo[ReminderPlan.UserInfoKey.pageId], "its tap only opens Pikos")
    }

    func testPlanningAgainWithNothingChangedTouchesNothing() {
        let plan = ReminderPlan(reminders(200))
        let changes = ReminderPlan(reminders(200)).changes(from: plan.requests)

        XCTAssertEqual(changes.stale, [])
        XCTAssertEqual(changes.added, [])
    }

    /// The last one rang since, so the plan has room for one more and the notice moves with it.
    func testARefreshTopsUpThePlanAndMovesTheLastOneNoticeLater() {
        let held = Array(ReminderPlan(reminders(200)).requests.dropFirst())
        let changes = ReminderPlan(Array(reminders(200).dropFirst())).changes(from: held)

        XCTAssertEqual(changes.stale, [])
        XCTAssertEqual(changes.added.map(\.identifier), ["r060", ReminderPlan.lastOneIdentifier])
    }

    func testAPageTickedOnAnotherDeviceIsTakenBackAndTheRestAreLeftAlone() {
        let held = ReminderPlan([reminder("ticked"), reminder("open")]).requests
        let changes = ReminderPlan([reminder("open")]).changes(from: held)

        XCTAssertEqual(changes.stale, ["ticked"])
        XCTAssertEqual(changes.added, [])
    }

    func testAReminderThatChangedReplacesTheOneHeld() {
        let held = ReminderPlan([reminder("a")]).requests
        let changed = [
            reminder("a", title: "Dentist, bring the form"),
            reminder("a", fireAt: "2099-05-27T14:45:00"),
            reminder("a", isExplicit: true),
            reminder("a", isFloating: false),
        ]

        for one in changed {
            let changes = ReminderPlan([one]).changes(from: held)
            XCTAssertEqual(changes.stale, [])
            XCTAssertEqual(changes.added.map(\.identifier), ["a"])
        }
    }

    func testAReminderAnOlderVersionPlannedIsReplaced() {
        let content = UNMutableNotificationContent()
        content.title = "Dentist"
        let old = UNNotificationRequest(identifier: "a", content: content, trigger: nil)

        XCTAssertEqual(ReminderPlan([reminder("a")]).changes(from: [old]).added.map(\.identifier), ["a"])
    }

    // qa: IOS-232
    func testAReminderThatCouldNotBeCompletedComesBackAtOnceAsTheSamePage() throws {
        let original = try XCTUnwrap(ReminderPlan([reminder("a")]).requests.first)

        let again = ReminderPlan.notCompleted(original)

        XCTAssertEqual(again.identifier, original.identifier)
        XCTAssertNil(again.trigger, "it's shown now")
        XCTAssertEqual(again.content.title, "Dentist")
        XCTAssertEqual(again.content.body, "Pikos couldn’t complete this. Unlock your iPhone, then try again.")
        XCTAssertEqual(again.content.categoryIdentifier, ReminderPlan.categoryIdentifier, "with its Complete button")
        XCTAssertEqual(again.content.userInfo[ReminderPlan.UserInfoKey.pageId] as? String, "page-a")
    }
}
