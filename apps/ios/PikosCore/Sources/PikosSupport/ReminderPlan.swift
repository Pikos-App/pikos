import Foundation
import PikosCore
import UserNotifications

/// The notifications iOS should be holding for this workspace, and what to change to get there.
public struct ReminderPlan {
    /// Soonest first.
    public let requests: [UNNotificationRequest]

    /// How far ahead to ask the workspace, nearest first, moving on while the last answer didn't
    /// fill the plan. A repeating page has a reminder for every day asked about, so a year is read
    /// only when two weeks leave room: iOS may never grant a background refresh, and a page set
    /// for the spring still has to ring if Pikos isn't opened before then.
    public static let horizonsInDays: [UInt32] = [14, 366]

    /// The most reminders planned at once. iOS keeps the 64 soonest pending requests and drops the
    /// rest silently, and `lastOneIdentifier` takes a place of its own.
    public static let limit = 60

    public static let categoryIdentifier = "app.pikos.reminder"

    /// Arrives with the last reminder of a full plan, since only opening Pikos plans the rest and
    /// they'd otherwise stop without a word. Every new plan moves it later.
    public static let lastOneIdentifier = "app.pikos.reminders.last-one"

    public enum UserInfoKey {
        public static let pageId = "pageId"
        static let contents = "contents"
    }

    /// `upcoming` is sorted soonest first, as the workspace returns it.
    public init(_ upcoming: [UpcomingReminder], timeZone: TimeZone = .current) {
        let planned = upcoming.prefix(Self.limit)
        var requests = planned.compactMap { Self.request(for: $0, timeZone: timeZone) }

        let isCutShort = upcoming.count > planned.count
        if isCutShort, let last = requests.last { requests.append(Self.lastOne(alongside: last)) }

        self.requests = requests
    }

    public static func isFull(_ upcoming: [UpcomingReminder]) -> Bool { upcoming.count > limit }

    /// What to take back from iOS and what to hand it. A request iOS already holds is left alone:
    /// clearing them all first would leave none if the app were stopped partway, and would lose one
    /// that came due in between.
    public func changes(from pending: [UNNotificationRequest]) -> (
        stale: [String], added: [UNNotificationRequest]
    ) {
        let held = Dictionary(
            pending.map { ($0.identifier, Self.contents(of: $0)) }, uniquingKeysWith: { first, _ in first })
        let wanted = Set(requests.map(\.identifier))

        let stale = pending.map(\.identifier).filter { !wanted.contains($0) }
        let added = requests.filter { request in
            guard let contents = held[request.identifier] else { return true }
            return contents != Self.contents(of: request)
        }
        return (stale, added)
    }

    private static func contents(of request: UNNotificationRequest) -> String? {
        request.content.userInfo[UserInfoKey.contents] as? String
    }

    /// Identified by the workspace's key, which is distinct per occurrence and lead, and threaded
    /// by page so several reminders for one page stack in Notification Center.
    private static func request(for reminder: UpcomingReminder, timeZone: TimeZone) -> UNNotificationRequest? {
        let pinnedZone = reminder.isFloating ? nil : timeZone
        guard let components = ReminderNotification.fireComponents(reminder.fireAt, pinnedTo: pinnedZone)
        else { return nil }

        let content = UNMutableNotificationContent()
        content.title = reminder.title.isEmpty ? String(localized: "Untitled") : reminder.title
        content.body = ReminderNotification.body(
            scheduledStart: reminder.scheduledStart, fireAt: reminder.fireAt)
        content.sound = .default
        content.interruptionLevel = reminder.isExplicit ? .timeSensitive : .active
        content.threadIdentifier = reminder.pageId
        content.categoryIdentifier = categoryIdentifier
        content.userInfo = [
            UserInfoKey.pageId: reminder.pageId,
            UserInfoKey.contents: [
                reminder.fireAt, pinnedZone?.identifier ?? "floating", reminder.isExplicit ? "set" : "default",
                content.body, content.title,
            ].joined(separator: "\n"),
        ]
        return UNNotificationRequest(
            identifier: reminder.key,
            content: content,
            trigger: UNCalendarNotificationTrigger(dateMatching: components, repeats: false))
    }

    /// The reminder shown again at once, for when Complete was tapped and the workspace couldn't be
    /// opened, as on a phone not yet unlocked since it started. iOS takes a banner down when its
    /// button is tapped, so without this the page would look ticked.
    public static func notCompleted(_ request: UNNotificationRequest) -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = request.content.title
        content.body = String(localized: "Pikos couldn’t complete this. Unlock this device, then try again.")
        content.sound = .default
        content.threadIdentifier = request.content.threadIdentifier
        content.categoryIdentifier = request.content.categoryIdentifier
        content.userInfo = request.content.userInfo
        return UNNotificationRequest(identifier: request.identifier, content: content, trigger: nil)
    }

    private static func lastOne(alongside last: UNNotificationRequest) -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = String(localized: "Open Pikos to keep your reminders coming")
        content.body = String(localized: "This device holds \(limit) at a time, and that was the last one.")
        content.sound = .default
        content.userInfo = [UserInfoKey.contents: "\(last.identifier)\n\(contents(of: last) ?? "")"]
        return UNNotificationRequest(
            identifier: lastOneIdentifier, content: content, trigger: last.trigger)
    }
}
