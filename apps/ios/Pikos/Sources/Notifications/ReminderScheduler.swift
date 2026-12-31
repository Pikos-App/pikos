import BackgroundTasks
import Observation
import PikosCore
import PikosSupport
// Before the iOS 26 SDK its settings and delivered notifications are not marked Sendable.
@preconcurrency import UserNotifications
import os

/// Reminders, as local notifications planned ahead.
///
/// iOS suspends a process within seconds of backgrounding, so the desktop's wake-every-minute
/// loop would fire almost nothing. Instead the workspace is asked what fires next, each becomes a
/// `UNNotificationRequest` the OS delivers on its own (`ReminderPlan`), and the whole plan is
/// worked out again whenever anything could have changed it. That is cheap and is what makes a
/// page moved, completed or deleted stop ringing with no bookkeeping.
///
/// Not here, deliberately: quiet hours, because Focus is the same control on the phone, and the
/// desktop's fired log, because the OS delivers without waking the app and the plan is rebuilt
/// from the workspace, not from history.
@MainActor
@Observable
public final class ReminderScheduler {
    /// Whether the OS will show anything at all, so the settings row can say which switch, ours or
    /// the system's, is off.
    public private(set) var authorization: UNAuthorizationStatus = .notDetermined

    /// What the last plan produced. A count of zero with reminders enabled and permission granted
    /// is not a fault: nothing in the next year asked.
    public private(set) var plannedCount = 0

    /// The soonest reminder in the plan: a named time can be checked against the day, a count
    /// cannot.
    public private(set) var nextPlanned: UpcomingReminder?

    /// Reminders are due and nobody has been asked whether Pikos may ring them, because they came
    /// from sync or a calendar rather than from something done here (PKOS-0238).
    public private(set) var isWaitingForPermission = false

    /// The task identifier the OS wakes the app under. Declared once here and
    /// once in `project.yml`; a mismatch means the registration throws and no
    /// refresh ever lands.
    public nonisolated static let refreshTaskIdentifier = "app.pikos.reminders.refresh"
    /// `nonisolated`, because the notification delegate reads it on whatever queue the system calls it on.
    nonisolated static let completeActionIdentifier = "app.pikos.reminder.complete"

    private let workspace: @MainActor () -> Workspace?
    private let preferences: () -> Preferences
    private nonisolated static let log = Logger(subsystem: "app.pikos", category: "reminders")

    /// Takes the workspace as a closure for the same reason the sync store
    /// does: it opens asynchronously after construction.
    public init(
        workspace: @escaping @MainActor () -> Workspace?,
        preferences: @escaping () -> Preferences = { .shared }
    ) {
        self.workspace = workspace
        self.preferences = preferences
    }

    // MARK: - Permission

    public func refreshAuthorization() async {
        #if DEBUG
            if let permissionStandIn {
                authorization = permissionStandIn
                return
            }
        #endif
        authorization = await UNUserNotificationCenter.current().notificationSettings()
            .authorizationStatus
    }

    /// Ask because the person chose Allow, then plan what may now ring.
    public func allow() async {
        await requestAuthorization()
        await sync()
    }

    /// Re-plan after the person set a reminder or a time, the one plan that may ask.
    public func reminderActionHappened() async {
        mayAsk = true
        await sync()
    }

    private var mayAsk = false

    #if DEBUG
        /// The system's answer in a UI test, which can't take back one a simulator already has.
        /// `PIKOS_NOTIFICATIONS` starts it `allowed`, `unasked`, where asking allows, or `refused`.
        /// Any other value leaves it to the system.
        private var permissionStandIn: UNAuthorizationStatus? = {
            switch ProcessInfo.processInfo.environment["PIKOS_NOTIFICATIONS"] {
            case "allowed": .authorized
            case "unasked": .notDetermined
            case "refused": .denied
            default: nil
            }
        }()
    #endif

    private func requestAuthorization() async {
        #if DEBUG
            if permissionStandIn != nil {
                permissionStandIn = .authorized
                await refreshAuthorization()
                return
            }
        #endif
        do {
            _ = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
        } catch {
            // Denied, or the prompt could not be shown. The status read below
            // says which, and the settings row shows it.
            Self.log.notice("asking for notification permission failed: \(FailureText.kind(error), privacy: .public)")
        }
        await refreshAuthorization()
    }

    /// The actions a delivered reminder offers without opening the app. Registered once at launch,
    /// before any notification could be delivered: an unseen category renders no buttons and no error.
    /// buttons and no error.
    public static func registerCategories() {
        let complete = UNNotificationAction(
            identifier: completeActionIdentifier,
            title: String(localized: "Complete"),
            options: [])
        let category = UNNotificationCategory(
            identifier: ReminderPlan.categoryIdentifier,
            actions: [complete],
            intentIdentifiers: [],
            options: [])
        UNUserNotificationCenter.current().setNotificationCategories([category])
    }

    // MARK: - Planning

    /// Bring the pending reminders in line with the workspace's current answer. Idempotent, and safe
    /// to call more often than needed. It must not run twice at once and interleave removals with
    /// additions, so `syncing` folds a mid-sync call into one more pass.
    public func sync() async {
        #if DEBUG
            // A permission prompt over a design screenshot is noise, not a test of reminders.
            if DemoWorkspace.isRequested { return }
        #endif
        if syncing {
            syncAgain = true
            return
        }
        syncing = true
        defer { syncing = false }
        repeat {
            syncAgain = false
            await plan()
        } while syncAgain
    }

    private var syncing = false
    private var syncAgain = false

    private func plan() async {
        let center = UNUserNotificationCenter.current()
        let asks = mayAsk
        mayAsk = false
        await refreshAuthorization()

        let settings = preferences()
        guard settings.remindersEnabled else {
            center.removeAllPendingNotificationRequests()
            plannedCount = 0
            nextPlanned = nil
            isWaitingForPermission = false
            return
        }
        // Woken in the background before the phone is first unlocked, or partway through a restore,
        // there is no workspace to ask, and what was planned from it still has to ring.
        guard let workspace = workspace() else {
            Self.log.notice("no workspace to plan reminders from, so the last plan stands")
            return
        }

        let upcoming: [UpcomingReminder]
        do {
            upcoming = try await self.upcoming(
                in: workspace, defaultMinutes: settings.defaultReminderMinutes)
        } catch {
            // A workspace that cannot answer leaves the last plan standing:
            // stale reminders beat none, and the next write re-plans.
            Self.log.error(
                "planning reminders failed, so the last plan stands: \(FailureText.kind(error), privacy: .public): \(FailureText.detail(error), privacy: .private)"
            )
            return
        }

        let isUnasked = authorization == .notDetermined && !upcoming.isEmpty
        if isUnasked, asks { await requestAuthorization() }
        isWaitingForPermission = isUnasked && authorization == .notDetermined

        guard authorization == .authorized || authorization == .provisional else {
            center.removeAllPendingNotificationRequests()
            plannedCount = 0
            nextPlanned = nil
            return
        }

        await tidyDelivered(in: center, workspace: workspace)

        let plan = ReminderPlan(upcoming)
        let changes = plan.changes(from: await center.pendingNotificationRequests())
        // Before adding, so the two together never pass the number iOS keeps.
        center.removePendingNotificationRequests(withIdentifiers: changes.stale)
        center.removeDeliveredNotifications(withIdentifiers: [ReminderPlan.lastOneIdentifier])
        var failed = 0
        for request in changes.added {
            do {
                try await center.add(request)
            } catch {
                // One bad request must not stop the rest being planned.
                failed += 1
                Self.log.error(
                    "scheduling the reminder \(request.identifier, privacy: .public) failed: \(FailureText.kind(error), privacy: .public)"
                )
            }
        }
        plannedCount = plan.requests.count - failed
        nextPlanned = upcoming.first
    }

    private func upcoming(in workspace: Workspace, defaultMinutes: Int64) async throws -> [UpcomingReminder] {
        var upcoming: [UpcomingReminder] = []
        for days in ReminderPlan.horizonsInDays {
            upcoming = try await workspace.upcomingReminders(
                timezone: TimeZone.current.identifier, horizonDays: days, defaultMinutes: defaultMinutes)
            if ReminderPlan.isFull(upcoming) { break }
        }
        return upcoming
    }

    /// Take down delivered reminders for pages that are now done, skipped or gone. Pending requests are
    /// rebuilt on every plan and so follow a completion, but delivered ones sit in Notification
    /// Center, and a banner for a task ticked an hour ago makes the rest untrusted. Only `NotFound`
    /// counts as gone; any other failure leaves the notification, since a stale banner beats one
    /// removed on a guess.
    private func tidyDelivered(in center: UNUserNotificationCenter, workspace: Workspace) async {
        let delivered = await center.deliveredNotifications()
        guard !delivered.isEmpty else { return }

        // One read per page, not per notification: several reminders for one
        // page share its answer.
        var pageIds: Set<String> = []
        for notification in delivered {
            if let id = notification.request.content.userInfo[ReminderPlan.UserInfoKey.pageId] as? String {
                pageIds.insert(id)
            }
        }
        var finished: Set<String> = []
        for id in pageIds {
            do {
                let page = try await workspace.getPage(id: id)
                if page.pageStatus.isClosed { finished.insert(id) }
            } catch WorkspaceError.NotFound {
                finished.insert(id)
            } catch {
                // Left alone, as the doc says.
                Self.log.notice(
                    "reading \(id, privacy: .public) to tidy its reminders failed: \(FailureText.kind(error), privacy: .public)"
                )
            }
        }
        guard !finished.isEmpty else { return }

        let stale = delivered.filter { notification in
            guard let id = notification.request.content.userInfo[ReminderPlan.UserInfoKey.pageId] as? String
            else { return false }
            return finished.contains(id)
        }
        center.removeDeliveredNotifications(withIdentifiers: stale.map(\.request.identifier))
    }

    static func showAgain(_ request: UNNotificationRequest, in center: UNUserNotificationCenter) async {
        log.error("no workspace to complete a page in, so its reminder is shown again")
        do {
            try await center.add(ReminderPlan.notCompleted(request))
        } catch {
            log.error("showing the reminder again failed: \(FailureText.kind(error), privacy: .public)")
        }
    }

    // MARK: - Background refresh

    /// Ask the OS to wake the app in a while so the plan is extended. Twelve hours is a request,
    /// not a promise: a refresh that never comes costs nothing until the plan is used up.
    public static func scheduleBackgroundRefresh() {
        let request = BGAppRefreshTaskRequest(identifier: refreshTaskIdentifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 12 * 60 * 60)
        // Replaces a pending request of the same identifier. A refused submission (Simulator, or the
        // identifier missing from Info.plist) isn't worth surfacing: the app re-plans whenever opened.
        do {
            try BGTaskScheduler.shared.submit(request)
        } catch {
            log.notice("asking for a background refresh failed: \(FailureText.kind(error), privacy: .public)")
        }
    }
}

/// Handles a reminder being tapped or acted on, hopping to the main actor before touching the
/// app. "Complete" writes without opening anything, which is why it is offered.
///
/// These are the completion-handler forms because Swift calls the `async` forms' handlers off the
/// main thread, and iOS takes its picture of the app inside that call, which aborts it there.
final class ReminderNotificationDelegate: NSObject, UNUserNotificationCenterDelegate, Sendable {
    private let onOpen: @MainActor (String) -> Void
    /// False when there was no workspace to complete the page in.
    private let onComplete: @MainActor (String) async -> Bool

    init(
        onOpen: @escaping @MainActor (String) -> Void,
        onComplete: @escaping @MainActor (String) async -> Bool
    ) {
        self.onOpen = onOpen
        self.onComplete = onComplete
    }

    /// A reminder that lands while the app is open is still shown: the one failure a reminder
    /// cannot have is the user not seeing it.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping @Sendable () -> Void
    ) {
        Task { @MainActor in
            await answer(response, in: center)
            completionHandler()
        }
    }

    @MainActor
    private func answer(_ response: UNNotificationResponse, in center: UNUserNotificationCenter) async {
        let info = response.notification.request.content.userInfo
        guard let pageId = info[ReminderPlan.UserInfoKey.pageId] as? String else { return }
        let action = response.actionIdentifier
        if action == ReminderScheduler.completeActionIdentifier {
            let hadWorkspace = await onComplete(pageId)
            if !hadWorkspace {
                await ReminderScheduler.showAgain(response.notification.request, in: center)
            }
        } else if action == UNNotificationDefaultActionIdentifier {
            onOpen(pageId)
        }
    }
}
