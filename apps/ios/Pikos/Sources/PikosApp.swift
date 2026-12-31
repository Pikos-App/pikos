import AppIntents
import BackgroundTasks
import CoreSpotlight
import MetricKit
import PikosCore
import PikosEditorBridge
import PikosSupport
import SwiftUI
import UserNotifications
import WidgetKit
import os

@main
struct PikosApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    // No default values: `store` and `sync` are built together in `init` so the second can read
    // the first, and a default would construct a `WorkspaceStore` that is thrown away.
    @State private var store: WorkspaceStore
    @State private var settings = SettingsStore()
    @State private var sync: CalendarSyncStore
    @State private var exports: ExportStore
    @State private var reminders: ReminderScheduler
    @State private var route = Route.shared
    /// The home screen's search, kept in step with the workspace. Only the shell talks to it.
    @State private var spotlight: SpotlightIndexer
    @State private var deviceSync: DeviceSync

    /// Held for the life of the app: the notification center keeps only a weak reference to its
    /// delegate, and a dropped one would leave a reminder's tap opening the app wherever it was.
    private let notificationDelegate: ReminderNotificationDelegate

    private let breakdownListener = BreakdownListener()

    init() {
        Waiting.started(.openPikos)
        MXMetricManager.shared.add(breakdownListener)

        // App Intents run in this process and reach the router through `@Dependency`. Registered
        // here because an intent may be what launched the app.
        AppDependencyManager.shared.add { Route.shared }

        // An alert fills its default answer with the tint and writes on it in white, which dark's own
        // accent is too light for.
        UIView.appearance(whenContainedInInstancesOf: [UIAlertController.self]).tintColor =
            UIColor(Color.interactiveFill)

        // SwiftUI can't set a search token's ground, and the system's grey is too light for its white
        // text in dark. The app's own is light in light, which only iOS 26 is known to write on in dark ink.
        if #available(iOS 26.0, *) {
            UISearchTextField.appearance().tokenBackgroundColor = UIColor(Color.surfaceActive)
        }

        // The sync store reads the workspace through a closure: `WorkspaceStore.start()` opens it
        // asynchronously, so capturing nil once would leave sync permanently unable to do anything.
        let pages = WorkspaceStore()
        _store = State(initialValue: pages)
        let calendars = CalendarSyncStore(workspace: { pages.handle })
        _sync = State(initialValue: calendars)
        _exports = State(initialValue: ExportStore(workspace: { pages.handle }))
        let scheduler = ReminderScheduler(workspace: { pages.handle })
        _reminders = State(initialValue: scheduler)
        _spotlight = State(initialValue: SpotlightIndexer(workspace: { pages.handle }))
        let device = DeviceSync(
            workspace: { pages.handle },
            onApplied: {
                await pages.refreshFromOtherDevices()
                // In use, the screens re-plan once the changes stop. A push can wake the app with no
                // screen, or for too few seconds to wait, and a page ticked elsewhere must not ring.
                if UIApplication.shared.applicationState != .active { await scheduler.sync() }
            })
        _deviceSync = State(initialValue: device)

        // Here rather than in the first screen's task: a push can launch the app in the background,
        // where no screen appears, and Apple's sync engine takes the push only once it exists.
        Task { @MainActor in
            await pages.ensureStarted()
            await device.resume()
        }

        if let lost = FocusTimer.endActivitiesLeftByAKill() { pages.notice = lost }
        PikosTips.configure()

        #if DEBUG
            // A UI test run on a phone fails the moment the screen locks.
            if ProcessInfo.processInfo.environment[WorkspaceLocation.workspaceOverrideKey] != nil {
                UIApplication.shared.isIdleTimerDisabled = true
            }
            if Self.animationsAreOff { UIView.setAnimationsEnabled(false) }
        #endif

        // The delegate routes a tap through the same link a widget uses, and "Complete" through the
        // same store method as the checkbox, so a notification is not a second code path.
        let delegate = ReminderNotificationDelegate(
            onOpen: { pageId in
                if let url = URL(string: "pikos://page/\(pageId)") {
                    Route.shared.handle(url, store: pages)
                }
            },
            onComplete: { pageId in
                await pages.ensureStarted()
                guard pages.handle != nil else { return false }

                await pages.setStatus(pageId: pageId, done: true)
                // The banner can launch the app with no screen to do either: a second reminder for
                // this page would still ring here, and all of them on the other devices.
                await scheduler.sync()
                await device.localChangesHappened()
                return true
            })
        notificationDelegate = delegate
        UNUserNotificationCenter.current().delegate = delegate
        ReminderScheduler.registerCategories()

        // Registered before launch finishes. The handler asks for the next refresh and tops up the
        // reminders before it pulls the connected calendars, since iOS can stop it during a slow
        // one, then plans again over what arrived, so a meeting that just synced gets its reminder
        // in the same wake. The workspace may not be open in a background launch, so it is opened
        // on demand.
        // The main queue: the handler is main-actor code, and on the scheduler's own queue the
        // isolation check stopped the app every time a refresh ran.
        BGTaskScheduler.shared.register(
            forTaskWithIdentifier: ReminderScheduler.refreshTaskIdentifier, using: .main
        ) { task in
            // The task object is not Sendable; it crosses into the main actor in a box, is
            // completed exactly once there, and is never shared beyond that.
            let handle = BackgroundTaskHandle(task: task)
            let work = Task { @MainActor in
                ReminderScheduler.scheduleBackgroundRefresh()
                await pages.ensureStarted()
                await scheduler.sync()
                await calendars.syncAll(quiet: true)
                await scheduler.sync()
                handle.task.setTaskCompleted(success: true)
            }
            task.expirationHandler = { work.cancel() }
        }
    }

    #if DEBUG
        /// Set by UI tests, which otherwise wait out every animation.
        private static let animationsAreOff = ProcessInfo.processInfo.environment["PIKOS_ANIMATIONS"] == "off"
    #endif

    /// See the comment at the registration above.
    private struct BackgroundTaskHandle: @unchecked Sendable {
        let task: BGTask
    }

    var body: some Scene {
        WindowGroup {
            #if DEBUG
                if let board = WidgetGallery.requestedBoard {
                    WidgetGallery(board: board)
                } else if let share = ShareGallery.requestedShare {
                    ShareGallery(share: share)
                } else if DetailGallery.isRequested {
                    DetailGallery()
                } else {
                    // SwiftUI's own animations don't read UIKit's switch.
                    shell.transaction { transaction in
                        guard Self.animationsAreOff else { return }
                        transaction.disablesAnimations = true
                        transaction.animation = nil
                    }
                }
            #else
                shell
            #endif
        }
        .commands { MenuCommands(route: route) }
    }

    /// A folder that can't be reached is said by the page that needs it.
    private func prepareEditor() {
        guard let assetRoot = try? WorkspaceLocation.assetsURL() else { return }
        ReadyEditor.shared.prepareSoon(assetRoot: assetRoot)
    }

    private var shell: some View {
        RootView(spotlight: spotlight)
            .environment(store)
            .environment(settings)
            .environment(sync)
            .environment(exports)
            .environment(reminders)
            .environment(route)
            .environment(deviceSync)
            .onChange(of: store.dataVersion) {
                Task { await deviceSync.localChangesHappened() }
            }
            .onChange(of: store.typedSaves) {
                Task { await deviceSync.localChangesHappened() }
            }
            .onReceive(
                NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)
            ) { _ in
                Task {
                    if await store.reopenAfterFailure() { await deviceSync.resume() }
                    if store.handle != nil { prepareEditor() }
                    await deviceSync.fetchNow()
                }
            }
            .onReceive(
                NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)
            ) { _ in
                Waiting.appLeft()
                deviceSync.appLeft()
                Task { await deviceSync.localChangesHappened() }
            }
            // Opening the workspace runs migrations, so it happens once, in the app process: a
            // widget must never be the one that migrates.
            .task {
                await store.ensureStarted()
                prepareEditor()
                // An intent or deep link may have arrived while the workspace was opening.
                route.applyPending(to: store)
                #if DEBUG
                    await DemoWorkspace.applyScreen(route: route, store: store)
                #endif
                await reminders.sync()
                // The launch's own `.active` arrives while the workspace is still opening, so
                // the foreground sync skips it; this is that sync for a cold launch.
                if await sync.syncIfStale() {
                    await store.refresh()
                }
            }
            .onOpenURL { url in route.handle(url, store: store) }
            // A page chosen from the home screen's search goes through the same link a widget tap
            // uses, so Spotlight is not a second code path.
            .onContinueUserActivity(CSSearchableItemActionType) { activity in
                guard let pageId = SpotlightIndexer.pageId(from: activity),
                    let url = URL(string: "pikos://page/\(pageId)")
                else { return }
                route.handle(url, store: store)
            }
    }
}

extension View {
    /// Where each `Route.Destination` leads, in whichever stack holds `Route.path`.
    func routeDestinations() -> some View {
        navigationDestination(for: Route.Destination.self) { destination in
            switch destination {
            case .page(let id, let source, let facts): EditorScreen(pageId: id, opening: facts).zooms(from: source)
            case .search(let draft): SearchScreen(draft: draft)
            }
        }
    }
}

struct RootView: View {
    let spotlight: SpotlightIndexer

    @Environment(Route.self) private var route
    @Environment(WorkspaceStore.self) private var store
    @Environment(SettingsStore.self) private var settings
    @Environment(ReminderScheduler.self) private var reminders
    @Environment(CalendarSyncStore.self) private var calendars
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.horizontalSizeClass) private var widthClass
    @Environment(\.verticalSizeClass) private var heightClass

    /// Until the last visit has been read back, leaving the app must not write over it.
    @State private var hasRestored = false
    @Namespace private var pageZoom

    private static let log = Logger(subsystem: "app.pikos", category: "left-off")

    private var seriesMoveTitle: String {
        let title = store.seriesMove.map { $0.page.title.isEmpty ? String(localized: "Untitled") : $0.page.title }
        return String(localized: "Move “\(title ?? "")”?")
    }

    /// Each step below wraps the one before it, and is a method of its own because the compiler gives up
    /// on type-checking them as one chain.
    var body: some View {
        let layout = ShellLayout(horizontal: widthClass, vertical: heightClass)

        screensKeptCurrent(in: layout)
            // An App Intent can ask for a scope at any time. `Route.showToday()` has no store to move
            // (it runs from `perform()`, which has no view), so it records the request and this applies it.
            .onChange(of: route.pendingView) { _, pending in
                guard pending != nil else { return }
                route.applyPending(to: store)
            }
            .onChange(of: route.homeScreenAction, initial: true) { _, action in
                guard let action else { return }
                route.homeScreenAction = nil
                perform(action)
            }
            .onChange(of: route.menuCommand) { _, command in
                guard let command else { return }
                route.menuCommand = nil
                perform(command, in: layout)
            }
            .onAppear { restoreDraft() }
            // On the next turn of the run loop, since letters wait while the first keyboard is brought up.
            .onReceive(
                NotificationCenter.default.publisher(for: UITextView.textDidBeginEditingNotification)
                    .receive(on: RunLoop.main)
            ) { _ in Waiting.ended(.startPage) }
            // `initial` because a push or a background refresh can have opened the workspace before there
            // was a screen.
            .onChange(of: store.isLoading, initial: true) { _, loading in
                guard !loading, !hasRestored else { return }
                Task {
                    await restorePlace()
                    hasRestored = true
                }
            }
            // Forgotten once back in use, so a page that crashes the app isn't opened again by the next launch.
            .onChange(of: hasRestored && scenePhase == .active) { _, isInUse in
                if isInUse { forgetPlace() }
            }
            .preferredColorScheme(settings.colorScheme)
            .environment(\.calendar, settings.calendar)
    }

    private func screens(in layout: ShellLayout) -> some View {
        @Bindable var route = route

        return Group {
            if let failure = store.openFailure {
                FailedOpenScreen(failure: failure)
            } else if layout == .split {
                WorkspaceSplitView()
            } else {
                // The path lives on the router so a `pikos://page/<id>` link can push from outside.
                NavigationStack(path: $route.path) {
                    WorkspaceScreen()
                        .routeDestinations()
                }
            }
        }
        .environment(\.shellLayout, layout)
        .environment(\.pageZoom, pageZoom)
        .tint(.textAction)
        .noticeLifetime()
        .reminderOffer()
        .writeFeedback()
    }

    private func screensWithSheets(in layout: ShellLayout) -> some View {
        @Bindable var route = route

        return screens(in: layout)
            // Above the shell rather than in it, so a sheet stays up when the window changes shape.
            .pageActionSheets($route.pageActions)
            .sheet(isPresented: $route.isSettingsPresented, onDismiss: { route.settingsOpensOn = nil }) {
                SettingsScreen(opensOn: route.settingsOpensOn)
                    .failureAlert(isHeld: !route.isSettingsPresented)
            }
            .sheet(isPresented: $route.isTrashPresented) {
                TrashSheet().failureAlert(isHeld: !route.isTrashPresented)
            }
            .sheet(isPresented: $route.isFolderManagerPresented) {
                FolderManagerSheet().failureAlert(isHeld: !route.isFolderManagerPresented)
            }
            // One sheet for quick add, wherever it was asked for, so the prefill is read and cleared
            // in one place.
            .sheet(
                isPresented: $route.isQuickAddPresented,
                // Otherwise the next manual open would inherit the last link's text or calendar slot.
                // `onDismiss` is declared before `content`, so it cannot be a second trailing closure.
                onDismiss: { route.clearQuickAddPrefill() }
            ) {
                QuickAddSheet(
                    draft: route.quickAddPrefill.isEmpty
                        ? route.quickAddDraft : Route.QuickAddDraft(line: route.quickAddPrefill),
                    prefillDate: route.quickAddPrefillDate,
                    prefillMinutes: route.quickAddPrefillMinutes,
                    context: route.quickAddContext)
            }
    }

    private func screensWithAlerts(in layout: ShellLayout) -> some View {
        screensWithSheets(in: layout)
            // Errors surface above every tab, so a failed write on the calendar is not an
            // alert waiting on the page list.
            .failureAlert(isHeld: route.isSheetPresented)
            // An alert rather than an action sheet: on an iPad a sheet asked from the root has no
            // control to point at.
            .alert(
                seriesMoveTitle,
                isPresented: Binding(
                    get: { store.seriesMove != nil },
                    set: { if !$0 { store.seriesMove = nil } }
                ),
                presenting: store.seriesMove,
                actions: { move in
                    Button("This date") {
                        Task { await store.moveDate(of: move.page, to: move.start, end: move.end) }
                    }
                    .keyboardShortcut(.defaultAction)
                    if move.canSplit {
                        Button("This and following dates") {
                            Task { await store.splitSeries(move) }
                        }
                    }
                    Button("All dates") {
                        Task { await store.moveSeries(move) }
                    }
                    Button("Cancel", role: .cancel) {}
                },
                message: { move in
                    Text(
                        move.canSplit
                            ? "It repeats. Move just this date, this and the dates after it, or every date it has."
                            : "It repeats. Move just this date, or every date it has.")
                }
            )
            .alert(
                "Started a new workspace",
                isPresented: Binding(
                    get: { store.startupNote != nil },
                    set: { if !$0 { store.startupNote = nil } }
                ),
                actions: { Button("OK", role: .cancel) {} },
                message: { Text(store.startupNote ?? "") }
            )
    }

    private func screensKeptCurrent(in layout: ShellLayout) -> some View {
        screensWithAlerts(in: layout)
            // A page added by Siri, a widget or a Shortcut lands while the app is suspended, so coming
            // back to the foreground re-reads the workspace.
            .onChange(of: scenePhase) { previous, phase in
                let isLeaving = previous == .active
                if isLeaving { keepPlace() }

                switch phase {
                case .active:
                    route.followDay(in: layout, calendar: settings.calendar)
                    guard !store.isLoading else { return }
                    // The list first so what is here shows at once, then the calendars if it has been a
                    // while, then the list again if they brought anything: that second refresh bumps the
                    // version, which re-plans the reminders.
                    Task {
                        await store.saveUnsaved()
                        await store.refresh()
                        await store.fileSharedItems()
                        if await calendars.syncIfStale() {
                            await store.refresh()
                        }
                    }
                case .background:
                    // Leaving is the last moment this process is sure to run for a while: re-plan the
                    // horizon and ask to be woken to extend it.
                    Task { await reminders.sync() }
                    ReminderScheduler.scheduleBackgroundRefresh()
                default:
                    break
                }
            }
            // Midnight with the app open, or a clock change.
            .onReceive(
                NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)
            ) { _ in
                route.followDay(in: layout, calendar: settings.calendar)
                guard !store.isLoading else { return }
                Task { await store.refresh() }
            }
            .onReceive(
                NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange).receive(on: RunLoop.main)
            ) { _ in
                route.followDay(in: layout, calendar: settings.calendar)
                guard !store.isLoading else { return }
                Task {
                    // The shared Rust looks at the zone at most once a second.
                    try? await Task.sleep(for: .milliseconds(1100))
                    await store.refresh()
                }
            }
            // Every write can move, add or remove a reminder and change what a widget shows, so both
            // follow the version rather than guessing which writes matter. Debounced by cancellation:
            // a bulk move plans once, after the last write.
            .task(id: store.dataVersion) {
                guard store.dataVersion > 0 else { return }
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled else { return }
                await reminders.sync()
                WidgetCenter.shared.reloadAllTimelines()
            }
            // A list's order is a preference, not a write, so `dataVersion` doesn't move with it.
            .onChange(of: settings.sortVersion) { _, _ in WidgetCenter.shared.reloadAllTimelines() }
            // The home screen's search index follows the same signal, more slowly: nobody is searching
            // Spotlight for a page they typed three seconds ago, and a burst of writes catches up once.
            .task(id: store.dataVersion) {
                guard store.dataVersion > 0 else { return }
                try? await Task.sleep(for: .seconds(4))
                guard !Task.isCancelled else { return }
                await spotlight.reindex()
            }
            .onChange(of: store.reminderActions) { _, _ in Task { await reminders.reminderActionHappened() } }
            // The two preferences that change the plan without a write.
            .onChange(of: settings.remindersEnabled) { _, _ in Task { await reminders.sync() } }
            .onChange(of: settings.defaultReminderMinutes) { _, _ in
                Task { await reminders.sync() }
            }
    }

    private func perform(_ action: HomeScreenAction) {
        route.closeSheets()

        switch action {
        case .quickAdd: route.handle(URL(string: "pikos://quick-add")!, store: store)
        case .search: route.handle(URL(string: "pikos://search")!, store: store)
        case .newPage:
            Waiting.startedPage()
            Task { await openBlankPage() }
        }
    }

    private func perform(_ command: MenuCommand, in layout: ShellLayout) {
        let isWorkspaceReachable = store.openFailure == nil && !UIApplication.shared.isShowingModal
        guard isWorkspaceReachable else { return }

        switch command {
        case .newPage: route.presentQuickAdd(from: store, in: layout)
        case .closePage: route.path = []
        case .settings:
            route.isSwitcherPresented = false
            route.isSettingsPresented = true
        case .search: route.openSearch(replacing: layout == .split)
        case .back: route.goBack()
        }
    }

    private func openBlankPage() async {
        await store.ensureStarted()

        let defaultFolder = store.fileableFolders.first { $0.id == settings.defaultFolderID }
        guard let page = await store.createPage(NewPage(title: "", folderId: defaultFolder?.id)) else { return }

        route.openBlank(page: page.id)
    }

    private func restoreDraft() {
        do {
            if let draft = try Route.QuickAddDraft.file.read() { route.quickAddDraft = draft }
        } catch {
            Self.log.error("couldn't read the quick add draft: \(FailureText.kind(error), privacy: .public)")
        }
    }

    private func keepPlace() {
        guard hasRestored else { return }

        do {
            try LeftOff.file.save(
                LeftOff(
                    pageId: route.openPageId, view: store.scope.leftOffView, pane: route.pane.rawValue,
                    span: route.calendarSpan?.rawValue))
        } catch {
            Self.log.error("couldn't keep the place for next time:\(FailureText.kind(error), privacy: .public)")
        }
    }

    private func forgetPlace() {
        do {
            try LeftOff.file.clear()
        } catch {
            Self.log.error("couldn't forget the place left off:\(FailureText.kind(error), privacy: .public)")
        }
    }

    /// Land back on the view and the page that were open, if the app was only just put away.
    ///
    /// Somewhere the reader, a link or an intent went during launch wins. A page or folder trashed
    /// since, here or on another device, is not brought back.
    private func restorePlace() async {
        guard let workspace = store.handle else { return }

        do {
            guard let place = try LeftOff.file.read(), place.isRecent(), isAtLaunchPlace else { return }

            withTransaction(\.disablesAnimations, true) { restoreView(of: place) }

            guard let pageId = place.pageId,
                try await !workspace.listTrashedPages().contains(where: { $0.id == pageId })
            else { return }

            _ = try await workspace.getPage(id: pageId)

            let isElsewhere = route.wasSentSomewhere || !route.path.isEmpty
            if isElsewhere { return }

            withTransaction(\.disablesAnimations, true) { route.path = [.page(pageId)] }
        } catch WorkspaceError.NotFound {
            // Deleted for good since, which is routine.
        } catch {
            Self.log.error("couldn't go back to the place left off: \(FailureText.kind(error), privacy: .public)")
        }
    }

    private var isAtLaunchPlace: Bool {
        !route.wasSentSomewhere && route.path.isEmpty && route.pane == .list && store.scope == .today
    }

    private func restoreView(of place: LeftOff) {
        if let scope = store.scope(for: place.view) { store.scope = scope }
        if let pane = Route.Pane(rawValue: place.pane) { route.pane = pane }
        route.calendarSpan = place.span.flatMap(CalendarSpan.init(rawValue:))
    }
}
