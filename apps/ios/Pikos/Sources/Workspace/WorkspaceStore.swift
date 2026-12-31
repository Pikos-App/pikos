import Accessibility
import Foundation
import Observation
import PikosCore
import PikosSupport
import UIKit
import os

/// The app's single connection to the workspace, and the state the UI observes.
///
/// One store, one `Workspace`, one writer: views read `pages` and call the methods here rather than
/// holding a `Workspace`, so a write and the list refresh after it each happen in one place.
///
/// `@MainActor` because everything it publishes drives SwiftUI; the FFI calls are `async` and work
/// off the main thread.
@MainActor
@Observable
public final class WorkspaceStore {
    /// What the app is currently showing. Hashable because SwiftUI's `tag(_:)` requires it.
    public enum Scope: Hashable {
        case today
        case upcoming
        case inbox
        case folder(id: String, name: String)

        /// Every view lists open work only; finished work has its own section, see
        /// `completedScope`.
        var query: PageQuery {
            switch self {
            case .today, .upcoming:
                // The date views have their own listings, which arrive already
                // sectioned; this query is unused for them.
                return PageQuery()
            case .inbox:
                return PageQuery(folder: .inbox, openOnly: true)
            case .folder(let id, _):
                return PageQuery(folder: .folder(id: id), openOnly: true)
            }
        }

        /// What this view's Completed section means: Today and Upcoming ask what finished today,
        /// across every folder, since they have no folder of their own; a folder asks what has ever
        /// been finished in it.
        var completedScope: CompletedScope {
            switch self {
            case .today, .upcoming: return .today
            case .inbox: return .inbox
            case .folder(let id, _): return .folder(id: id)
            }
        }

        /// Whether this view's order comes from the schedule rather than the user's arrangement, so
        /// a sort control has nothing to act on. These are also the two that arrive in sections.
        var isDateGrouped: Bool {
            switch self {
            case .today, .upcoming: return true
            case .inbox, .folder: return false
            }
        }

        var isFolder: Bool {
            if case .folder = self { return true }
            return false
        }

        /// The Inbox and a folder are read a window at a time; the date views are read whole.
        var listScope: ListScope? {
            switch self {
            case .today, .upcoming: return nil
            case .inbox: return .inbox
            case .folder(let id, _): return .folder(id: id)
            }
        }

        var title: String {
            switch self {
            case .today: return String(localized: "Today")
            case .upcoming: return String(localized: "Upcoming")
            case .inbox: return String(localized: "Inbox")
            case .folder(_, let name): return name
            }
        }

        var leftOffView: LeftOff.View {
            switch self {
            case .today: return .today
            case .upcoming: return .upcoming
            case .inbox: return .inbox
            case .folder(let id, _): return .folder(id: id)
            }
        }
    }

    /// Nil for a folder that is gone.
    func scope(for view: LeftOff.View) -> Scope? {
        switch view {
        case .today: return .today
        case .upcoming: return .upcoming
        case .inbox: return .inbox
        case .folder(let id):
            return folders.first { $0.id == id }.map { .folder(id: $0.id, name: $0.name) }
        }
    }

    /// One run of rows under one heading. Every view produces these, even a folder (one untitled
    /// section), so a screen never branches on whether it draws a list or a set of lists.
    public struct Section: Identifiable, Hashable {
        /// Stable across refreshes, so SwiftUI keeps scroll position and row
        /// identity when the contents change under it.
        public let id: String
        /// `nil` for a view that is one undifferentiated list.
        public let title: String?
        public let pages: [PageSummary]
    }

    public private(set) var sections: [Section] = [] {
        didSet { placeReadMore() }
    }

    /// Rows the Inbox or a folder reads at a time: a screen shows about fifteen, and the rest is
    /// room for a flick before the next window is needed. A debug build takes `PIKOS_WINDOW_SIZE`,
    /// so a UI test can cross windows without seeding hundreds of pages.
    static let windowSize: Int = {
        #if DEBUG
            if let size = ProcessInfo.processInfo.environment["PIKOS_WINDOW_SIZE"].flatMap(Int.init), size > 0 {
                return size
            }
        #endif
        return 200
    }()

    /// The order the Inbox or a folder is read in, the reader's choice, set by the screen.
    public var listSort: PageSort.Mode = .manual {
        didSet {
            guard listSort != oldValue, scope.listScope != nil else { return }
            loadedRows = 0
            isNewList = true
            Task { await refresh() }
        }
    }

    /// Where the list's next window starts, or nil once it's all loaded.
    public private(set) var nextWindow: String? {
        didSet { placeReadMore() }
    }

    /// The row that, coming into view, reads the next window: far enough from the end of the
    /// section that grows that a flick doesn't reach it first. Worked out once per read rather
    /// than on every redraw.
    public private(set) var readMoreAt: String?

    private func placeReadMore() {
        guard nextWindow != nil, let pages = sections.first(where: { $0.id == windowedSection })?.pages else {
            readMoreAt = nil
            return
        }
        readMoreAt = pages.dropLast(50).last?.id ?? pages.last?.id
    }

    /// The section more windows are added to.
    private var windowedSection: String { scope == .today ? "overdue" : "all" }

    /// How many rows the list has loaded, so a refresh after a write re-reads those and no more.
    private var loadedRows = 0

    /// Every listed page, regardless of section. Derived so it cannot fall out of step with
    /// `sections`.
    public var pages: [PageSummary] { sections.flatMap(\.pages) }
    public private(set) var folders: [Folder] = []

    /// Set when something failed in a way the user should see; cleared on dismiss. Shown by the
    /// shell rather than any one screen, so a failed write on the calendar says so there.
    public var failure: FailureNotice?

    /// A failure whose message already says what went wrong, under a generic title.
    public var errorMessage: String? {
        get { failure?.message }
        set { failure = newValue.map { FailureNotice(title: String(localized: "Something went wrong"), message: $0) } }
    }

    /// The last change worth feeling, once its write has landed. The root plays each, so a surface
    /// that starts one of these writes plays nothing of its own.
    private(set) var landing = Landing()

    private func land(_ kind: Landing.Kind) {
        landing = Landing(kind: kind, number: landing.number + 1)
    }

    /// Plays a finished page's tap as its check lands, or the day's when it was the last one today.
    private func landFinish(of start: String?, tick: Tick) async {
        let finishesDay = await isLastOfToday(start, tick: tick)
        Task {
            try? await Task.sleep(until: tick.began + .seconds(TickMoment.checkLands), clock: .continuous)
            land(finishesDay ? .finishedTheDay : .finished)
        }
    }

    /// Whether a page finished just now, due today or earlier, left nothing open for today. In a fast
    /// run only the newest tick can, or two would each find the day empty.
    private func isLastOfToday(_ start: String?, tick: Tick) async -> Bool {
        let wasDue = start.map { $0.prefix(10) <= DayLabel.today() } ?? false
        guard let workspace, wasDue else { return false }
        do {
            let left = try await workspace.listTodayWindow(after: nil, limit: 1)
            return tick.number == lastTick
                && left.earlier.pages.isEmpty && left.slippedToday.isEmpty && left.today.isEmpty
        } catch {
            logQuietly("read whether today is done", error)
            return false
        }
    }

    /// Counts what the person did here that can make a reminder ring: setting one, or giving a page a
    /// time. Sync and calendars write without passing through these, so they never count.
    public private(set) var reminderActions = 0

    private func countTime(_ start: String?) {
        let isTimed = start?.contains("T") == true
        if isTimed { reminderActions += 1 }
    }

    /// A typed line can give an all-day page a reminder too, which its date alone doesn't show.
    private func countReminder(addedWith created: [Page]) async {
        guard let workspace, let first = created.first, let start = first.scheduledStart else { return }

        let isAllDay = !start.contains("T")
        guard isAllDay else {
            countTime(start)
            return
        }

        do {
            let reminders = try await workspace.listPageReminders(pageId: first.id)
            if !reminders.isEmpty { reminderActions += 1 }
        } catch {
            logQuietly("read the new page’s reminders", error, id: first.id)
        }
    }

    private static let log = Logger(subsystem: "app.pikos", category: "workspace")

    /// Shows what failed and why, and logs the same naming the page or folder `id` and the error's
    /// kind. The message stays private in the log: a refusal can quote a tag or folder name.
    private func fail(_ doing: String, _ error: Error, id: String? = nil) {
        failure = FailureNotice(doing: doing, error: error)
        Self.log.error(
            "couldn't \(doing, privacy: .public)\(id.map { " \($0)" } ?? "", privacy: .public): \(FailureText.kind(error), privacy: .public): \(FailureText.detail(error), privacy: .private)"
        )
    }

    /// For the failures that deliberately raise no alert, so they still leave a trace.
    private func logQuietly(_ doing: String, _ error: Error, id: String? = nil) {
        Self.log.notice(
            "couldn't \(doing, privacy: .public)\(id.map { " \($0)" } ?? "", privacy: .public): \(FailureText.kind(error), privacy: .public): \(FailureText.detail(error), privacy: .private)"
        )
    }

    /// Something that just happened and the way back from it, for a few seconds. One mechanism for
    /// every "done, undo?" moment, so there is one countdown to keep in step. The shell draws and
    /// clears it; the store only says what happened.
    public struct Notice: Identifiable, Equatable {
        public let id = UUID()
        public let message: String
        public let action: Action?
        /// Set on a notice that stays until it's used or closed, and run when it's closed.
        public let onClose: (@MainActor () -> Void)?
        /// The page a move's Undo puts back, and the date it had.
        fileprivate let movedFrom: PreviousDate?

        /// The one thing worth offering on a notice, usually "Undo".
        public struct Action {
            public let title: String
            public let perform: @MainActor () async -> Void
        }

        public init(_ message: String, action: Action? = nil, onClose: (@MainActor () -> Void)? = nil) {
            self.init(message, action: action, onClose: onClose, movedFrom: nil)
        }

        fileprivate init(
            _ message: String, action: Action?, onClose: (@MainActor () -> Void)? = nil, movedFrom: PreviousDate?
        ) {
            self.message = message
            self.action = action
            self.onClose = onClose
            self.movedFrom = movedFrom
        }

        // By identity: a closure has no equality, and two notices with the
        // same words a minute apart are still two notices.
        public static func == (lhs: Notice, rhs: Notice) -> Bool { lhs.id == rhs.id }
    }

    public var notice: Notice?

    /// A repeating page put on a new date, waiting on This date, This and following dates or All dates.
    struct SeriesMove {
        let page: PageFacts
        let start: String
        let end: String?
        /// This and following is offered: the shared rule `Workspace.canSplitPageSeries` holds.
        let canSplit: Bool
    }

    /// Asked once, at the root, so every gesture that moves a repeating page asks in the same words.
    var seriesMove: SeriesMove?

    /// Something about opening the workspace that the reader has to be told once, and that a
    /// notice would let slip by.
    public var startupNote: String?

    /// Set when the workspace couldn't be opened at all, so the app shows that instead of a list
    /// whose every action would do nothing.
    public private(set) var openFailure: OpenFailure?

    public struct OpenFailure: Equatable {
        public let message: String
        /// Only a backup put back opens it again. Any other failure is the phone's or the build's, and
        /// a restore there would throw away good work.
        public let isDamaged: Bool
    }

    /// True until the first load completes, so "still loading" is distinct from "genuinely empty",
    /// which would read as data loss.
    public private(set) var isLoading = true

    /// Every repeating page's rule in words, by page id. Read with the list,
    /// since a hold menu on a list row can't change once it's open.
    private(set) var repeatLabels: [String: RepeatLabel] = [:]

    /// Bumped whenever the workspace has been written to and re-read. The list observes `pages`,
    /// but the calendar's occurrences are not in it, so it observes this to avoid showing a stale
    /// range.
    public private(set) var dataVersion = 0

    /// Bumped in the same update that puts a write's or a sync's changed rows on screen, so the list
    /// can animate on it. A view or an order just chosen, and a window read by scrolling, leave it
    /// alone: those rows replace or extend the list rather than change it.
    public private(set) var rowChanges = 0

    public enum ListState {
        /// `sections` still holds the last view's rows, kept so a switch doesn't blink empty.
        case reading
        case read
        case failed
    }

    /// Where the view last chosen stands. A read that fails once it's `read` keeps the rows it has.
    public private(set) var listState = ListState.reading

    /// Open pages in the view past the last window read.
    private var openPagesNotRead = 0

    /// Every open page in the view, read or not. Nil until the view has been read.
    public var openCount: Int? {
        listState == .read ? pages.count + openPagesNotRead : nil
    }

    /// The pages under a section's heading, read or not.
    public func count(of section: Section) -> Int {
        section.pages.count + (section.id == windowedSection ? openPagesNotRead : 0)
    }

    private func noteWindow(_ window: PageWindow) {
        nextWindow = window.next
        loadedRows = window.pages.count
        openPagesNotRead = max(0, Int(window.total ?? 0) - window.pages.count)
    }

    /// True until the view and order last chosen have their first rows.
    private var isNewList = true

    private func noteRowChange() {
        guard !isNewList else { return }

        rowChanges += 1
        FeedbackRecord.note("rows", in: .moved)
    }

    /// Bumped by each save of the open page while it's typed in, its body or its header, which
    /// leaves `dataVersion` alone so the list isn't re-read on every keystroke. iCloud sync follows
    /// both, or typing would wait in the workspace until the editor closed.
    public private(set) var typedSaves = 0

    #if DEBUG
        /// How long the list last took to catch up with a change, for the speed tests.
        public private(set) var lastRefresh: Duration?
        /// Every read since the workspace opened, as of the list's last catch-up, for the count check.
        public private(set) var readCount: ReadCount?
    #endif

    public var scope: Scope = .today {
        didSet {
            guard scope != oldValue else { return }
            // The finished pages belong to the view that was showing; the new view's are a
            // different set. Dropped rather than re-fetched, so the section starts collapsed and
            // costs nothing until opened.
            isCompletedExpanded = false
            completedPages = []
            completedTotal = 0
            completedDone = 0
            hasLoadedCompleted = false
            loadedRows = 0
            nextWindow = nil
            openPagesNotRead = 0
            listState = .reading
            isNewList = true
            heldTicks = [:]
            comingBack = [:]
            lastTickOnToday = nil
            Waiting.started(.switchView)
            Task { await refresh() }
        }
    }

    /// What this view has loaded of its finished pages, newest first. Empty until the section is
    /// opened. A folder accumulates completed pages without limit, so this is the one paginated
    /// list.
    public private(set) var completedPages: [PageSummary] = []

    /// How many done and skipped pages this view has in total, which is usually more
    /// than `completedPages.count`. The difference is what "Show more" is for.
    public private(set) var completedTotal: UInt32 = 0

    /// The done ones alone, which is the count beside Completed.
    public private(set) var completedDone: UInt32 = 0

    /// Whether the Completed section is open. Held here rather than by the list screen because it
    /// changes with what the section has loaded: while the screen owned it, a scope switch dropped
    /// the rows and kept the section open, so it read "Loading…" for good.
    public private(set) var isCompletedExpanded = false

    /// Whether this scope's first page of finished work has arrived. Distinct
    /// from `completedPages.isEmpty`, which is also true for a view that
    /// genuinely has nothing finished in it — a state that should say so.
    public private(set) var hasLoadedCompleted = false

    private var workspace: Workspace?

    /// The open workspace, for the one caller that needs the handle. `CalendarSyncStore` keeps its
    /// own state, because folding its failures (a server down, a rotated password) into
    /// `errorMessage` would show "could not read or write" over all of them. Read-only: every write
    /// still goes through a method here or on that store.
    public var handle: Workspace? { workspace }

    /// Whether Today asks for a first page: from a first launch until any page is added or arrives
    /// from another device. Not kept, so quitting ends it too, as on the desktop.
    public private(set) var invitesFirstPage = false

    public init() {}

    /// Open the workspace and load the first screen's worth of data. Separate from `init` because
    /// it can fail and is async. Goes through `ensureStarted`, so a create made while the shell is
    /// still opening waits for the same open.
    public func start() async {
        await ensureStarted()
    }

    private func open() async {
        #if DEBUG
            await SlowOpen.wait()
        #endif
        do {
            let url = try WorkspaceLocation.databaseURL()
            // Decided before the open, which creates the file. First launch is a property of the
            // disk, not of a preference, which would survive "Delete all data" and be forgotten by
            // a reinstall.
            var isNewWorkspace = !FileManager.default.fileExists(atPath: url.path)
            do {
                workspace = try await Workspace.open(path: url.path)
            } catch WorkspaceError.MadeByAnotherBuild {
                _ = try WorkspaceLocation.setAside()
                isNewWorkspace = true
                workspace = try await Workspace.open(path: url.path)
                startupNote = String(
                    localized: "This phone’s workspace was made by a test build of Pikos that this one can’t read, so Pikos started a new one. The old one is in Files, under Pikos › Set aside.")
            }
            openFailure = nil
            starterDatesClearedOn = nil
            // After the open, so SQLite's sidecar files get the class too. The app is the only
            // writer, so this is the one place it can be applied without racing.
            do {
                try WorkspaceLocation.applyProtectionClass()
            } catch {
                Self.log.error("couldn't apply the data protection class: \(FailureText.kind(error), privacy: .public)")
            }
            SwipeRowTip.isPastFirstLaunch = !isNewWorkspace
            if isNewWorkspace {
                #if DEBUG
                    if let count = DemoWorkspace.perfPageCount {
                        await DemoWorkspace.seedForSpeed(self, count: count)
                    } else if DemoWorkspace.isRequested {
                        await DemoWorkspace.seed(self)
                    } else {
                        await seedStartHere()
                        await StartingPages.seed(self)
                    }
                #else
                    await seedStartHere()
                #endif
            }
            await refresh()
            await fileSharedItems()
        } catch {
            isLoading = false
            Waiting.gaveUp()
            var isDamaged = false
            if case WorkspaceError.Damaged = error { isDamaged = true }
            openFailure = OpenFailure(message: FailureText.message(error), isDamaged: isDamaged)
            Self.log.fault(
                "couldn't open the workspace: \(FailureText.kind(error), privacy: .public): \(FailureText.detail(error), privacy: .private)"
            )
        }
    }

    /// Fill a brand-new workspace with `StarterPages`.
    ///
    /// Seeded only when the database did not exist before this open, so a restored or synced
    /// workspace is never given pages its owner did not write.
    /// A seed that fails isn't worth an alert at first launch: the workspace works without it.
    private func seedStartHere() async {
        guard let workspace else { return }
        invitesFirstPage = true

        let folder: Folder
        do {
            folder = try await workspace.createFolder(
                name: StarterPages.folderName, color: StarterPages.folderColor)
        } catch {
            logQuietly("create the Start here folder", error)
            return
        }
        var preferences = Preferences.shared
        preferences.starterFolderID = folder.id

        #if DEBUG
            let firstLaunch = StartingPages.firstLaunch
        #else
            let firstLaunch = Date()
        #endif
        var welcomeId: String?
        for page in StarterPages.all {
            let schedule = page.slot?.schedule(from: firstLaunch)
            let created: Page
            do {
                created = try await workspace.createPage(
                    page: NewPage(
                        title: page.title, subtitle: nil, folderId: folder.id,
                        content: page.document(welcomeId: welcomeId), tags: StarterPages.tags,
                        scheduledStart: schedule?.start, scheduledEnd: schedule?.end))
            } catch {
                logQuietly("create a Start here page", error, id: folder.id)
                continue
            }
            let isWelcome = page.title == StarterPages.all.first?.title
            if isWelcome { welcomeId = created.id }

            guard schedule != nil else { continue }
            do {
                try await workspace.addPageReminder(pageId: created.id, minutesBefore: PageReminders.never)
            } catch {
                logQuietly("turn off a Start here page’s reminder", error, id: created.id)
            }
        }
        do {
            try await workspace.recordFirstRunSeed()
        } catch {
            logQuietly("record the first-run seed", error)
        }
    }

    /// Open the workspace if nothing has yet, for entry points that can run before the first
    /// screen's `.task` (a background refresh, a notification action). A second call while the
    /// first is opening waits for it.
    public func ensureStarted() async {
        if workspace != nil { return }
        if let opening {
            await opening.value
            return
        }
        let task = Task { await open() }
        opening = task
        await task.value
        opening = nil
    }

    /// Wait for the open under way to finish its first read too, when the folders are known.
    /// `ensureStarted` returns sooner, as soon as there is a workspace to write to.
    func ensureLoaded() async {
        if let opening {
            await opening.value
        } else {
            await ensureStarted()
        }
    }

    private var opening: Task<Void, Never>?

    /// Try the open again as Pikos comes back to the front, which is all it takes once a full phone
    /// has room. True once it opens. A damaged workspace waits for a backup instead.
    func reopenAfterFailure() async -> Bool {
        guard let openFailure, !openFailure.isDamaged else { return false }

        await ensureStarted()
        return workspace != nil
    }

    /// Read again after iCloud brought changes in.
    func refreshFromOtherDevices() async {
        invitesFirstPage = false
        await refresh()
    }

    public func refresh() async {
        guard let workspace else { return }
        #if DEBUG
            let started = ContinuousClock.now
            defer {
                lastRefresh = started.duration(to: .now)
                readCount = workspace.readCount()
            }
        #endif
        await clearLapsedStarterDates(workspace)
        refreshes += 1
        let generation = refreshes
        do {
            // Sequential: two local SQLite queries in single-digit milliseconds gain nothing from
            // overlap.
            let loaded = keepingHeldRows(in: try await load(scope, generation: generation))
            let leavesTodayEmpty = scope == .today && loaded.allSatisfy(\.pages.isEmpty)
            if leavesTodayEmpty {
                let line = await readTomorrowLine(workspace)
                guard refreshes == generation else { throw StaleRead() }
                tomorrowLine = line
            }

            if loaded != sections { noteRowChange() }
            sections = loaded
            isNewList = false
            listState = .read
            try await refreshAroundTheList(workspace)
            Waiting.ended(.openPikos)
            Waiting.ended(.switchView)
        } catch is StaleRead {
            // The view or its order changed while this read was out; the change's own read follows.
        } catch {
            let leavesNothingToShow = listState != .read && refreshes == generation
            if leavesNothingToShow {
                sections = []
                listState = .failed
            }
            isLoading = false
            Waiting.gaveUp()
            fail("load the list", error)
        }
    }

    /// Once a day, before the first read that would show a starter page as overdue.
    private func clearLapsedStarterDates(_ workspace: Workspace) async {
        let today = DayLabel.today()
        guard starterDatesClearedOn != today else { return }

        starterDatesClearedOn = today
        do {
            try await workspace.clearLapsedFirstRunDates()
        } catch {
            logQuietly("clear the Start here pages’ past dates", error)
        }
    }

    private var starterDatesClearedOn: String?

    /// A list just read, with the rows still showing their tick kept where they are, so a change made
    /// meanwhile doesn't cut a hold short.
    private func keepingHeldRows(in read: [Section]) -> [Section] {
        let held = Set(heldTicks.keys)
        let isHolding = !isNewList && pages.contains { held.contains($0.id) }
        guard isHolding else { return read }

        let readIds = Set(read.map(\.id))
        let order = HeldRows.keep(
            Set(sections.filter { section in
                !readIds.contains(section.id) && section.pages.contains { held.contains($0.id) }
            }.map(\.id)),
            shown: sections.map(\.id), in: read.map(\.id), id: { $0 })

        return order.map { id in
            let shown = sections.first { $0.id == id }
            let pages = read.first { $0.id == id }?.pages ?? []
            let kept = HeldRows.keep(held, shown: shown?.pages ?? [], in: pages, id: \.id)
            if id == windowedSection { loadedRows += kept.count - pages.count }
            return Section(id: id, title: (shown ?? read.first { $0.id == id })?.title, pages: kept)
        }
    }

    /// A read that finished after its view or sort was left, or after a newer refresh started,
    /// and so isn't put on screen.
    private struct StaleRead: Error {}

    /// Refreshes started; a read is current only while its own number is the latest.
    private var refreshes = 0

    /// Everything a refresh reads besides the list's own rows.
    private func refreshAroundTheList(_ workspace: Workspace) async throws {
        folders = try await workspace.listFolders().map { folder in
            var folder = folder
            folder.color = CurrentPaletteColor.of(folder.color)
            return folder
        }
        repeatLabels = try await workspace.repeatLabels()
        await readCompleted()
        isLoading = false
        dataVersion += 1
    }

    private func readCompleted() async {
        // An opened section re-reads its rows; a closed one only its count, which the screen needs
        // to tell "nothing here yet" from a view whose pages are all finished.
        if hasLoadedCompleted {
            await reloadCompleted()
        } else {
            await countCompleted()
        }
    }

    /// Takes a ticked row out of the list instead of reading every loaded window again. A tick on a
    /// plain page removes only its own row, and the rows after it keep their order, so the list is
    /// what a re-read would return. The row goes by the tick's id rather than by a done status, which
    /// a read that started before the tick may have put back. A window emptied with more rows after
    /// it is read again, since nothing on screen would bring the next one in.
    private func takeOutTicked(_ pageId: String, _ tick: Tick) async {
        guard let workspace, isHeld(pageId, by: tick) else { return }
        let removesRowsOnly = scope != .upcoming
        guard removesRowsOnly else {
            heldTicks[pageId] = nil
            await refresh()
            return
        }

        #if DEBUG
            let started = ContinuousClock.now
            defer {
                lastRefresh = started.duration(to: .now)
                readCount = workspace.readCount()
            }
        #endif
        // Before the row goes, or the last one leaves an empty Today that doesn't yet know a page was
        // finished, and says so for a moment.
        do {
            try await refreshAroundTheList(workspace)
        } catch {
            fail("update the list", error)
        }
        let leavesTodayEmpty = scope == .today && pages.allSatisfy { heldTicks[$0.id] != nil }
        if leavesTodayEmpty { tomorrowLine = await readTomorrowLine(workspace) }

        guard isHeld(pageId, by: tick) else { return }
        heldTicks[pageId] = nil

        let windowedId = windowedSection
        var settled = sections.map { section in
            Section(id: section.id, title: section.title, pages: section.pages.filter { $0.id != pageId })
        }
        if scope == .today {
            settled = settled.filter { !$0.pages.isEmpty }
            let onlyToday = settled.allSatisfy { $0.id == "today" }
            if onlyToday { settled = [Section(id: "today", title: nil, pages: settled.first?.pages ?? [])] }
        }
        let windowEmptied = !settled.contains { $0.id == windowedId && !$0.pages.isEmpty }
        if windowEmptied && nextWindow != nil {
            await refresh()
            return
        }

        let wasInWindow = sections.contains { section in
            section.id == windowedId && section.pages.contains { $0.id == pageId }
        }
        if wasInWindow { loadedRows -= 1 }
        sections = settled
        noteRowChange()
        FeedbackRecord.note("tick", in: .moved)
    }

    /// The rows for one view, already grouped the way it is drawn. The date views come back
    /// sectioned from the workspace: both grouping rules are subtle (an all-day item stays "today"
    /// until midnight, a timed one slips when it passes, and an all-day item dated today sorts at
    /// *now*), and a Swift copy would drift from the one the desktop is graded against.
    private func load(_ scope: Scope, generation: Int) async throws -> [Section] {
        guard let workspace else { return [] }
        switch scope {
        case .today:
            // What slipped from earlier days is read a window at a time, since it grows without
            // limit; today's own pages come whole with the first window.
            let window = try await workspace.listTodayWindow(
                after: nil, limit: UInt32(max(Self.windowSize, loadedRows)))
            guard self.scope == scope, refreshes == generation else { throw StaleRead() }
            noteWindow(window.earlier)
            let todayPages = window.slippedToday + window.today
            // A heading only when there is something under it, and none at all
            // when nothing has slipped: a lone "Scheduled" over the only list on screen labels nothing.
            guard !window.earlier.pages.isEmpty else {
                return [Section(id: "today", title: nil, pages: todayPages)]
            }
            return [
                Section(id: "overdue", title: String(localized: "Overdue"), pages: window.earlier.pages),
                Section(id: "today", title: String(localized: "Scheduled"), pages: todayPages),
            ].filter { !$0.pages.isEmpty }

        case .upcoming:
            let today = DayLabel.today()
            let days = try await workspace.listUpcoming()
            guard self.scope == scope, refreshes == generation else { throw StaleRead() }
            return days.map { day in
                Section(
                    id: day.date,
                    title: DayLabel.relative(day.date, today: today),
                    pages: day.pages)
            }

        case .inbox, .folder:
            guard let listScope = scope.listScope else { return [] }
            let sort = listSort
            let window = try await workspace.listWindow(
                scope: listScope, sort: sort.listSort, after: nil,
                limit: UInt32(max(Self.windowSize, loadedRows)))
            guard self.scope == scope, listSort == sort, refreshes == generation else {
                throw StaleRead()
            }
            noteWindow(window)
            return [Section(id: "all", title: nil, pages: window.pages)]
        }
    }

    /// What tomorrow starts with, for a finished day's last line. Nil when tomorrow is empty.
    ///
    /// Read before Today's last row leaves: a line that arrives once the message is on screen is cut
    /// short until the row has finished moving, then pushes everything down.
    private(set) var tomorrowLine: String?

    private func readTomorrowLine(_ workspace: Workspace) async -> String? {
        let today = DayLabel.today()
        do {
            let days = try await workspace.listUpcoming()
            guard let tomorrow = days.first(where: { DayLabel.isTomorrow($0.date, today: today) }),
                let first = tomorrow.pages.first
            else { return nil }

            return FinishedDay.tomorrow(
                title: first.title, start: first.scheduledStart ?? tomorrow.date, total: tomorrow.pages.count)
        } catch {
            // The day's own line still shows; only the look ahead is missing.
            logQuietly("read what tomorrow starts with", error)
            return nil
        }
    }

    /// The list's next window, read when the reader scrolls near the end of what's loaded.
    public func loadMoreRows() async {
        await readOn(windows: 1, limit: Self.windowSize)
    }

    /// Read the rest of the list in one go, for Select All: every bulk verb keeps each page's
    /// date and folder for its Undo, so it needs the rows, not just their ids. Waits out a read
    /// already going, and returns whether every row is now loaded: a selection of part of a list
    /// would leave the rest out of whatever the person does next.
    public func loadAllRows() async -> Bool {
        while isLoadingMoreRows {
            try? await Task.sleep(for: .milliseconds(20))
        }
        await readOn(windows: .max, limit: 5_000)
        return nextWindow == nil
    }

    /// Read up to `windows` more windows after the last, and add them to the list at once.
    private func readOn(windows: Int, limit: Int) async {
        guard let workspace, let start = nextWindow, !isLoadingMoreRows else { return }
        isLoadingMoreRows = true
        defer { isLoadingMoreRows = false }
        let windowed = windowedSection
        var after: String? = start
        var more: [PageSummary] = []
        for _ in 0..<windows {
            guard let cursor = after else { break }
            let window: PageWindow?
            do {
                switch scope {
                case .today:
                    window = try await workspace.listTodayWindow(after: cursor, limit: UInt32(limit)).earlier
                case .inbox, .folder:
                    guard let listScope = scope.listScope else { return }
                    window = try await workspace.listWindow(
                        scope: listScope, sort: listSort.listSort, after: cursor, limit: UInt32(limit))
                case .upcoming:
                    window = nil
                }
            } catch {
                fail("load more of the list", error)
                return
            }
            guard let window else { return }
            more += window.pages
            after = window.next
        }
        // A refresh or another view landed while this read was out; its windows are the current ones.
        guard nextWindow == start else { return }
        sections = sections.map { section in
            section.id == windowed
                ? Section(id: section.id, title: section.title, pages: section.pages + more) : section
        }
        nextWindow = after
        openPagesNotRead = max(0, openPagesNotRead - more.count)
        loadedRows = sections.first { $0.id == windowed }?.pages.count ?? loadedRows
    }

    private var isLoadingMoreRows = false

    /// Move a page to sit between two others in the list's manual order, as a drag left it.
    /// Only those two are named, so a list that hasn't loaded every row can still be arranged.
    public func movePage(_ id: String, after: String?, before: String?) async {
        guard let workspace else { return }
        var before = before
        // Dropped below the last row read, with more after it: the neighbour is the next unread row.
        if before == nil, let next = nextWindow, let listScope = scope.listScope {
            do {
                before = try await workspace.listWindow(
                    scope: listScope, sort: listSort.listSort, after: next, limit: 1
                ).pages.first?.id
            } catch {
                // Without the neighbour the page lands after the last row read, still a place the
                // drag allowed.
                logQuietly("read the next row for a drop", error, id: id)
            }
        }
        // Moved here first, so the row stays where the finger left it while the write goes.
        if var pages = sections.first?.pages, let from = pages.firstIndex(where: { $0.id == id }) {
            let page = pages.remove(at: from)
            let to = after.flatMap { neighbour in pages.firstIndex { $0.id == neighbour } }.map { $0 + 1 } ?? 0
            pages.insert(page, at: to)
            sections = [Section(id: "all", title: nil, pages: pages)]
        }
        do {
            try await workspace.movePages(ids: [id], after: after, before: before)
        } catch WorkspaceError.Refused {
            // The list moved under the drag; the refresh below shows where things are now.
        } catch {
            fail("move the page", error, id: id)
        }
        await refresh()
    }

    // MARK: - Completed pages

    /// How many finished pages one fetch brings back.
    private static let completedPageSize: UInt32 = 20

    /// Open or close the section, loading the first page the first time it opens.
    /// Open or close the section, loading the first page the first time. Reopening shows what is
    /// there rather than re-querying.
    public func toggleCompleted() {
        isCompletedExpanded.toggle()
        guard isCompletedExpanded, !hasLoadedCompleted else { return }
        let asked = scope
        Task {
            let isRead = await fetchCompleted(offset: 0, replacing: true)
            guard scope == asked else { return }

            hasLoadedCompleted = isRead
            // Closed again, or the open section would say nothing is finished.
            if !isRead { isCompletedExpanded = false }
        }
    }

    /// Load the next page. The caller checks `hasMoreCompleted` first.
    public func loadMoreCompleted() async {
        guard hasMoreCompleted, !isLoadingMoreCompleted else { return }
        isLoadingMoreCompleted = true
        defer { isLoadingMoreCompleted = false }
        await fetchCompleted(offset: UInt32(completedPages.count), replacing: false)
    }

    private var isLoadingMoreCompleted = false

    public var hasMoreCompleted: Bool {
        completedPages.count < Int(completedTotal)
    }

    /// Re-read everything already on screen in one query. A write can add a row to the top (a page
    /// just ticked) or take one out, shifting every row after it, so re-fetching from offset 0 with
    /// the count shown is the only consistent way; per-page offsets would show one row twice and
    /// skip another.
    private func reloadCompleted() async {
        let shown = max(UInt32(completedPages.count), Self.completedPageSize)
        await fetchCompleted(offset: 0, replacing: true, limit: shown)
    }

    /// How many finished pages this view has, without reading any: a limit of zero still runs the
    /// `COUNT(*)` and returns no rows.
    private func countCompleted() async {
        await fetchCompleted(offset: 0, replacing: false, limit: 0)
    }

    /// Whether the read worked.
    @discardableResult
    private func fetchCompleted(
        offset: UInt32, replacing: Bool, limit: UInt32? = nil
    ) async -> Bool {
        guard let workspace else { return false }
        let asked = scope
        do {
            let result = try await workspace.listCompleted(
                scope: asked.completedScope,
                limit: limit ?? Self.completedPageSize,
                offset: offset)
            // A view switch while the read was out: these rows are the old view's.
            guard scope == asked else { return true }
            completedTotal = result.total
            completedDone = result.done
            if replacing {
                if hasLoadedCompleted && result.pages != completedPages { noteRowChange() }
                completedPages = result.pages
            } else {
                completedPages.append(contentsOf: result.pages)
            }
            return true
        } catch {
            fail("load the completed pages", error)
            return false
        }
    }

    // MARK: - Reads

    enum PageRead {
        case found(Page)
        case gone
        /// The reader has been told why.
        case failed
    }

    public func page(id: String) async -> Page? {
        guard case .found(let page) = await readPage(id: id) else { return nil }
        return page
    }

    func readPage(id: String) async -> PageRead {
        // A link can open the editor at launch, before the workspace has.
        await ensureStarted()
        guard let workspace else { return .failed }
        do {
            return .found(try await workspace.getPage(id: id))
        } catch let error as WorkspaceError {
            // A deleted page is routine (a stale deep link, a widget tap, a restored stack), not
            // worth an alert. `NotFound`, capitalised: UniFFI spells an error case as the Rust
            // variant, not in lowerCamelCase.
            if case .NotFound = error { return .gone }
            fail("open the page", error, id: id)
            return .failed
        } catch {
            fail("open the page", error, id: id)
            return .failed
        }
    }

    /// Everything the calendar draws for a visible range, inclusive of both ends, in `YYYY-MM-DD`.
    /// Not cached nor folded into `pages`: it needs recurring occurrences projected onto the days
    /// on screen, and the range changes as the user swipes, so a cache would be a staleness bug.
    /// Waits for the workspace to open, so a calendar still opening isn't taken for an empty one. Nil
    /// when the range couldn't be read.
    public func calendarRange(from start: String, to end: String) async -> [CalendarEntry]? {
        await ensureStarted()
        guard let workspace else { return nil }
        do {
            return try await workspace.calendarRange(start: start, end: end)
        } catch {
            fail("load the calendar", error)
            return nil
        }
    }

    /// Every tag on an open page, most used first, for the search screen's suggestions. One query
    /// over open pages, since finished ones add tags nobody filters by. Errors are swallowed: an
    /// empty suggestion list is no fault worth an alert.
    public func allTags() async -> [String] {
        await ensureStarted()
        guard let workspace else { return [] }
        let pages: [PageSummary]
        do {
            pages = try await workspace.listPages(query: PageQuery(openOnly: true))
        } catch {
            logQuietly("read the tags for suggestions", error)
            return []
        }
        var counts: [String: Int] = [:]
        for page in pages {
            for tag in page.tags { counts[tag, default: 0] += 1 }
        }
        return counts.sorted { lhs, rhs in
            lhs.value != rhs.value ? lhs.value > rhs.value : lhs.key < rhs.key
        }.map(\.key)
    }

    public func search(_ query: String, includeCompleted: Bool, limit: UInt32 = 50) async
        -> SearchResults?
    {
        await ensureStarted()
        guard let workspace, !query.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        do {
            return try await workspace.search(
                query: query, includeCompleted: includeCompleted, limit: limit)
        } catch {
            fail("search", error)
            return nil
        }
    }

    /// The pages opened most recently, for search to offer before anything is typed.
    /// An empty list on failure: search without suggestions still works.
    public func recentPages(limit: UInt32 = 10) async -> [PageSummary] {
        await ensureStarted()
        guard let workspace else { return [] }
        do {
            return try await workspace.recentPages(limit: limit)
        } catch {
            logQuietly("read the recent pages", error)
            return []
        }
    }

    /// Recency is a convenience, so a failed write is not worth interrupting the reader for.
    public func markOpened(pageId: String) async {
        guard let workspace else { return }
        do {
            try await workspace.markPageOpened(id: pageId)
        } catch {
            logQuietly("mark the page opened", error, id: pageId)
        }
    }

    // MARK: - Writes

    /// Save an edited document typed over `base`, the stored body the editor showed, and return
    /// the body stored after: the one typed, or its merge with a newer one saved elsewhere.
    ///
    /// Deliberately does not refresh the list: this runs on every debounced keystroke, and
    /// reloading under the user would be wasteful and janky. The list refreshes when the editor
    /// closes.
    public func saveDocument(pageId: String, json: String, base: String) async -> String? {
        guard let workspace else { return nil }
        let asked = ContinuousClock.now
        var stored: String?
        await untilWritten {
            do {
                stored = try await workspace.updatePage(
                    id: pageId, edit: PageEdit(content: json, baseContent: base)
                ).content
                typedSaves += 1
                Waiting.record(.savePage, since: asked)
            } catch {
                fail("save the page", error, id: pageId)
            }
        }
        return stored
    }

    private var unsaved = UnsavedEdits()

    func holdUnsaved(_ edit: PageEdit, pageId: String) {
        unsaved.hold(edit, for: pageId)
    }

    /// Try again to save what was typed and couldn't be, as Pikos comes back to the front or a page
    /// opens. The first that fails stops the rest, so a device still full says so once.
    func saveUnsaved() async {
        guard let workspace, !isSavingUnsaved, !unsaved.entries.isEmpty else { return }

        isSavingUnsaved = true
        defer { isSavingUnsaved = false }

        // Read again each time: a newer title saved meanwhile takes the older one out.
        while let held = unsaved.entries.first {
            do {
                _ = try await workspace.updatePage(id: held.pageId, edit: held.edit)
                typedSaves += 1
            } catch WorkspaceError.NotFound {
                logQuietly("save what was typed on a page since deleted", WorkspaceError.NotFound(entity: "page", id: held.pageId))
            } catch {
                fail("save what you typed", error, id: held.pageId)
                return
            }
            unsaved.remove(held)
        }
    }

    /// Opening a page and coming to the front can both ask at once.
    private var isSavingUnsaved = false

    /// Save the title or subtitle as it's typed. Like `saveDocument` it leaves the list alone; the
    /// field's commit when it lets go refreshes it. False when it wasn't saved.
    public func saveTypedHeader(pageId: String, edit: PageEdit) async -> Bool {
        guard let workspace else { return false }
        do {
            _ = try await workspace.updatePage(id: pageId, edit: edit)
            unsaved.saved(edit, for: pageId)
            typedSaves += 1
            return true
        } catch {
            fail("save the page’s title", error, id: pageId)
            return false
        }
    }

    /// Asks iOS for time to finish the write if the app is put away while it runs. The editor and
    /// the header save as the app leaves, which is when iOS suspends it within a second or two.
    func untilWritten(_ write: () async -> Void) async {
        let task = UIApplication.shared.beginBackgroundTask(withName: "Save")
        await write()
        if task != .invalid { UIApplication.shared.endBackgroundTask(task) }
    }

    /// Says nothing about where the page went, because the caller shows it.
    @discardableResult
    public func createPage(_ page: NewPage) async -> Page? {
        await write([page]).first
    }

    /// Creates every page or none of them, so what comes back is empty only when nothing was saved.
    public func createPages(_ pages: [NewPage]) async -> [Page] {
        let created = await write(pages)
        noticeIfOutOfView(created)

        return created
    }

    private func write(_ pages: [NewPage]) async -> [Page] {
        await ensureStarted()
        guard let workspace else { return [] }
        do {
            let created = try await workspace.createPages(pages: pages)
            invitesFirstPage = false
            countTime(created.first?.scheduledStart)
            await refresh()
            return created
        } catch {
            fail(pages.count == 1 ? "create the page" : "create the pages", error)
            return []
        }
    }

    /// Make an Inbox page of each item the share extension left, and say so. An item's file goes only
    /// once its page is written, so a failure leaves it for the next open.
    public func fileSharedItems() async {
        guard let workspace, !isFilingSharedItems else { return }

        isFilingSharedItems = true
        defer { isFilingSharedItems = false }

        var filed: [Page] = []
        do {
            for file in try SharedInbox.waiting() {
                do {
                    let item = try SharedInbox.read(file)
                    let page = NewPage(title: item.title, content: item.document)
                    filed.append(try await workspace.createPage(page: page))
                    try SharedInbox.remove(file)
                } catch {
                    fail("add something you shared to Pikos", error, id: file.lastPathComponent)
                }
            }
        } catch {
            fail("read what you shared to Pikos", error)
        }
        guard !filed.isEmpty else { return }

        invitesFirstPage = false
        await refresh()
        noticeIfOutOfView(filed)
    }

    /// Opening and coming to the front can both ask at once, which would file an item twice.
    private var isFilingSharedItems = false

    /// Add a reminder to a page, as minutes before its start. No refresh: a reminder changes
    /// nothing a list shows. Used by the path that builds a page by hand from a parsed line; quick
    /// add proper writes its reminders in the workspace.
    public func addReminder(pageId: String, minutesBefore: Int64) async {
        guard let workspace else { return }
        do {
            try await workspace.addPageReminder(pageId: pageId, minutesBefore: minutesBefore)
            reminderActions += 1
        } catch {
            fail("add the reminder", error, id: pageId)
        }
    }

    /// Put the folders in `orderedIds` order, applied before the write as `movePage` is.
    public func reorderFolders(_ orderedIds: [String]) async {
        let position = Dictionary(
            orderedIds.enumerated().map { ($1, $0) }, uniquingKeysWith: { first, _ in first })
        folders.sort { (position[$0.id] ?? Int.max) < (position[$1.id] ?? Int.max) }
        guard let workspace else { return }
        do {
            try await workspace.reorderFolders(orderedIds: orderedIds)
        } catch {
            fail("reorder the folders", error)
        }
        await refresh()
    }

    public func reminders(pageId: String) async -> PageReminders {
        guard let workspace else { return PageReminders([]) }
        do {
            return PageReminders(try await workspace.listPageReminders(pageId: pageId).map(\.minutesBefore))
        } catch {
            // Shown, since an empty chip would read as a page with no reminder.
            fail("read the page’s reminders", error, id: pageId)
            return PageReminders([])
        }
    }

    /// Put a lead on a page or take it off, as the desktop's reminder menu does.
    public func toggleReminder(pageId: String, minutes: Int64) async -> PageReminders {
        await writeReminders(pageId: pageId) { workspace, rows in
            switch PageReminders(rows.map(\.minutesBefore)).toggling(minutes) {
            case .remove(let lead):
                for row in rows where row.minutesBefore == lead {
                    try await workspace.deletePageReminder(id: row.id)
                }
            case .add(let lead, let clearingNever):
                if clearingNever { try await workspace.clearPageReminders(pageId: pageId) }
                try await workspace.addPageReminder(pageId: pageId, minutesBefore: lead)
                reminderActions += 1
            }
        }
    }

    public func setNeverRemind(pageId: String) async -> PageReminders {
        await writeReminders(pageId: pageId) { workspace, _ in
            try await workspace.clearPageReminders(pageId: pageId)
            try await workspace.addPageReminder(pageId: pageId, minutesBefore: PageReminders.never)
        }
    }

    /// Back to the default lead, or to no reminder on an all-day page.
    public func clearReminders(pageId: String) async -> PageReminders {
        await writeReminders(pageId: pageId) { workspace, _ in
            try await workspace.clearPageReminders(pageId: pageId)
        }
    }

    /// Bumps the data version rather than refreshing: no list shows a reminder, but the
    /// notification plan follows the version.
    private func writeReminders(
        pageId: String, _ write: (Workspace, [PageReminder]) async throws -> Void
    ) async -> PageReminders {
        guard let workspace else { return PageReminders([]) }
        do {
            try await write(workspace, try await workspace.listPageReminders(pageId: pageId))
            dataVersion += 1
        } catch {
            fail("change the reminder", error, id: pageId)
        }
        return await reminders(pageId: pageId)
    }

    /// Folders the user can file into, excluding any a calendar owns: the workspace refuses a page
    /// filed into one.
    public var fileableFolders: [Folder] {
        folders.filter { !$0.isExternalCalendar }
    }

    @discardableResult
    public func createFolder(named name: String) async -> Folder? {
        guard let workspace else { return nil }
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        do {
            let folder = try await workspace.createFolder(name: trimmed, color: nil)
            await refresh()
            return folder
        } catch {
            fail("create the folder", error)
            return nil
        }
    }

    public func renameFolder(id: String, to name: String) async {
        guard let workspace else { return }
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        do {
            _ = try await workspace.renameFolder(id: id, name: trimmed)
            if case .folder(let shown, _) = scope, shown == id {
                scope = .folder(id: id, name: trimmed)
            }
            await refresh()
        } catch {
            fail("rename the folder", error, id: id)
        }
    }

    /// Delete everything on this device. No trash, no undo, and nothing here asks: the screen
    /// offering this has asked twice. The workspace stays open afterwards, so this refreshes
    /// instead of tearing anything down. Returns whether it finished; a failure has been shown.
    @discardableResult
    public func deleteAllData() async -> Bool {
        guard let workspace else { return false }
        do {
            try await workspace.deleteAllData()
            try SharedInbox.clear()
            try Route.QuickAddDraft.file.clear()
            try Breakdown.file.clear()
            Route.shared.quickAddDraft = .init()
            // Back to the view that always has something to show, since the one
            // that was open may have been a folder that no longer exists.
            scope = .today
            await refresh()
            return true
        } catch {
            fail("delete all data", error)
            return false
        }
    }

    /// Put a backup back as this phone's workspace, then open it again. The restore closes the
    /// handle, so it runs as the store's open: anything that asks for the workspace meanwhile
    /// waits for the reopen rather than opening the file mid-copy. Returns whether the backup was put
    /// back; a failure has been shown.
    public func restore(_ backup: WorkspaceFiles.Backup) async -> Bool {
        guard let closing = workspace, opening == nil else { return false }

        workspace = nil
        return await reopen(with: backup) { try await closing.restoreBackup(backup: $0) }
    }

    /// `restore`, over a workspace too damaged to have opened.
    func restoreOverDamage(_ backup: WorkspaceFiles.Backup) async {
        guard openFailure?.isDamaged == true, opening == nil else { return }

        _ = await reopen(with: backup) {
            try await restoreDamagedWorkspace(workspacePath: WorkspaceLocation.databaseURL().path, backup: $0)
        }
    }

    private func reopen(
        with backup: WorkspaceFiles.Backup, replacing: @escaping (String) async throws -> Void
    ) async -> Bool {
        var isPutBack = false
        let task = Task {
            isPutBack = await putBack(backup, replacing: replacing)
            scope = .today
            await open()
        }
        opening = task
        await task.value
        opening = nil

        return isPutBack
    }

    private func putBack(
        _ backup: WorkspaceFiles.Backup, replacing: (String) async throws -> Void
    ) async -> Bool {
        do {
            // Images first: killed between the two, Pikos opens to the old pages and some spare
            // images, not to the backup's pages with theirs missing.
            if let assets = backup.assets {
                try WorkspaceFiles.restoreAssets(from: assets, into: WorkspaceLocation.assetsURL())
            }
            try await replacing(backup.database.path)
            return true
        } catch {
            fail("restore the backup", error)
            return false
        }
    }

    // MARK: - Focus timer

    /// Record a finished focus session, and return the sentence to show, in the desktop's words. A
    /// failed write is a sentence too, not `fail`'s alert: a lost session isn't worth stopping
    /// somebody mid-page.
    public func recordFocusSession(pageId: String, from began: Date, to ended: Date) async -> String {
        let notRecorded = String(localized: "Focus session finished, but it wasn’t recorded.")
        guard let workspace else { return notRecorded }

        do {
            let outcome = try await workspace.recordFocusSession(
                pageId: pageId,
                startedAt: WallClockDay.instant(from: began),
                endedAt: WallClockDay.instant(from: ended))
            switch outcome {
            case .recorded(_, let label): return label
            case .tooShort(let label): return label
            }
        } catch {
            logQuietly("record the focus session", error, id: pageId)
            return notRecorded
        }
    }

    /// `M:SS`, or `H:MM:SS` past an hour. Served by the workspace so both apps
    /// count the same way.
    public func focusElapsedLabel(seconds: Int) -> String {
        workspace?.focusElapsedLabel(seconds: Int64(seconds)) ?? ""
    }

    /// The colours a folder can be, served by the workspace. Read once and held, so this app is not
    /// a fourth place the palette is written down.
    public var paletteColors: [PaletteColor] {
        (workspace?.paletteColors() ?? []).map { color in
            var color = color
            color.value = CurrentPaletteColor.of(color.value) ?? color.value
            return color
        }
    }

    /// Set a folder's colour, or clear it with `nil`. Offered on a calendar's folder too: its
    /// colour is not the calendar's, and the write latches the choice so the next sync stops
    /// pulling the provider's colour back.
    public func setFolderColor(id: String, to color: String?) async {
        guard let workspace else { return }
        do {
            _ = try await workspace.setFolderColor(id: id, color: color)
            await refresh()
        } catch {
            fail("change the folder’s color", error, id: id)
        }
    }

    /// Move a folder to the trash, taking its pages with it, and offer both back. If it was the one
    /// shown, the scope falls back to Today rather than an empty list under a name that no longer
    /// exists.
    public func trashFolder(_ folder: Folder) async {
        guard let workspace else { return }
        let pageCount = await pageCount(inFolder: folder.id)

        do {
            try await workspace.trashFolder(id: folder.id)
            if case .folder(let shown, _) = scope, shown == folder.id {
                scope = .today
            }
            await refresh()
        } catch {
            fail("delete the folder", error, id: folder.id)
            return
        }

        let message: String
        switch pageCount {
        case nil: message = String(localized: "Deleted “\(folder.name)” and any pages in it")
        case 0: message = String(localized: "Deleted “\(folder.name)”")
        case 1: message = String(localized: "Deleted “\(folder.name)” and its 1 page")
        case let count?: message = String(localized: "Deleted “\(folder.name)” and its \(count) pages")
        }
        notice = Notice(
            message,
            action: Notice.Action(title: String(localized: "Undo")) { [weak self] in
                await self?.restoreFolder(id: folder.id)
            })
    }

    /// Open and finished pages in a folder, counted without reading them. Nil when they couldn't be
    /// counted, which only costs the delete's notice its number.
    private func pageCount(inFolder id: String) async -> Int? {
        guard let workspace else { return nil }
        do {
            let open = try await workspace.viewCounts().folders[id] ?? 0
            let finished = try await workspace.listCompleted(scope: .folder(id: id), limit: 0, offset: 0).total
            return Int(open) + Int(finished)
        } catch {
            logQuietly("count the folder’s pages", error, id: id)
            return nil
        }
    }

    private func restoreFolder(id: String) async {
        guard let workspace else { return }
        do {
            try await workspace.restoreFolder(id: id)
            await refresh()
        } catch {
            fail("restore the folder", error, id: id)
        }
    }

    /// Rename a page without opening it. Renaming must not load and re-save the body: that would
    /// restamp `content_schema_version` for a change that touched no content, and on a page written
    /// by a newer build be the overwrite the stamp exists to prevent.
    public func renamePage(id: String, to title: String) async {
        guard let workspace else { return }
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let edit = PageEdit(title: trimmed)
        await untilWritten {
            do {
                _ = try await workspace.updatePage(id: id, edit: edit)
                unsaved.saved(edit, for: id)
                await refresh()
            } catch {
                holdUnsaved(edit, pageId: id)
                fail("rename the page", error, id: id)
            }
        }
    }

    /// File a page into a folder, or `nil` for the Inbox. One call rather than a move and an
    /// unfile, because `nil` means the Inbox, not "leave it alone": `PageEdit.folder` draws that
    /// with an enum so a caller cannot lose it to an optional.
    @discardableResult
    public func movePage(id: String, toFolder folderId: String?) async -> Bool {
        guard let workspace else { return false }
        do {
            let assignment: FolderAssignment =
                folderId.map { .folder(id: $0) } ?? .inbox
            _ = try await workspace.updatePage(id: id, edit: PageEdit(folder: assignment))
            await refresh()
            return true
        } catch {
            fail("move the page", error, id: id)
            return false
        }
    }

    /// File a page from any gesture or menu, with the folder it came from offered back.
    func file(_ page: PageFacts, toFolder folderId: String?) async {
        guard !page.scheduleLocked, page.folderId != folderId,
            await movePage(id: page.id, toFolder: folderId)
        else { return }
        let destination =
            folderId.flatMap { id in folders.first { $0.id == id }?.name } ?? String(localized: "Inbox")
        let origin = page.folderId
        notice = Notice(
            String(localized: "Moved to \(destination)"),
            action: Notice.Action(title: String(localized: "Undo")) { [weak self] in
                await self?.movePage(id: page.id, toFolder: origin)
            })
    }

    /// Move a page to a date, or give one to a page that had none. Replaces the one-off date rather
    /// than adding a second: a page can hold several and shows the earliest ahead, so adding when
    /// the user meant moving lets the old date resurface.
    ///
    /// Both strings are local wall clocks, `yyyy-MM-dd` for all-day and `yyyy-MM-ddTHH:mm:ss` for
    /// timed; the workspace refuses a mismatched pair.
    public func setSchedule(pageId: String, start: String, end: String?) async {
        guard let workspace else { return }
        do {
            _ = try await workspace.setPageSchedule(
                pageId: pageId, scheduledStart: start, scheduledEnd: end)
            countTime(start)
            await refresh()
        } catch {
            fail("change the date", error, id: pageId)
        }
    }

    /// Send a page to one of the When days, keeping its time and length.
    /// Today on an overdue repeating page is Move to today, which asks nothing.
    func send(_ page: PageFacts, to choice: WhenChoice) async {
        if choice == .today, await isOverdueSeries(page) {
            await catchUpToToday(page)
            return
        }

        let moved = ScheduleShift.move(
            start: page.scheduledStart, end: page.scheduledEnd, toDay: choice.day())
        await move(page, to: moved.start, end: moved.end)
    }

    /// False for a calendar block on one of the series' later dates, which isn't the date that
    /// would move.
    private func isOverdueSeries(_ page: PageFacts) async -> Bool {
        guard let workspace, page.isRecurring, !page.scheduleLocked, let date = page.occurrenceDate,
            date < DayLabel.today()
        else { return false }

        do {
            return try await workspace.getPage(id: page.id).scheduledStart?.prefix(10) == date.prefix(10)
        } catch {
            logQuietly("read the open date of the series", error, id: page.id)
            return false
        }
    }

    private func catchUpToToday(_ page: PageFacts) async {
        guard let workspace else { return }
        do {
            let moved = try await workspace.moveSeriesToToday(
                pageId: page.id, timezone: TimeZone.current.identifier)
            countTime(page.scheduledStart)
            land(.moved)
            await refresh()
            let name = page.title.isEmpty ? String(localized: "Untitled") : page.title
            let today = DayLabel.today()
            let words = MoveWords.page(from: page.scheduledStart, start: today, end: nil, today: today)
            notice = Notice(
                String(localized: "“\(name)” \(words)"), action: moved.map { undoOverdueMoveAction([$0]) })
        } catch {
            fail("move the repeating page to today", error, id: page.id)
        }
    }

    /// Put a page on a new date from any gesture that carries one: a drop, When, the swipe's day.
    /// A repeating page asks whether that one date moves or the whole series (PKOS-0229). A
    /// calendar's series only ever moves the one date, since the series is upstream's.
    func move(_ page: PageFacts, to start: String, end: String?) async {
        let isAlreadyThere = start == page.scheduledStart && end == page.scheduledEnd
        if isAlreadyThere { return }

        if page.isRecurring && page.scheduleLocked {
            await moveDate(of: page, to: start, end: end)
            return
        }

        if page.isRecurring {
            guard let workspace, let date = page.occurrenceDate else { return }
            do {
                let canSplit = try await workspace.canSplitPageSeries(
                    pageId: page.id, originalDate: date, scheduledStart: start)
                seriesMove = SeriesMove(page: page, start: start, end: end, canSplit: canSplit)
            } catch {
                fail("move the repeating page", error, id: page.id)
            }
            return
        }

        await schedule(
            pageId: page.id, title: page.title, start: start, end: end,
            previousStart: page.scheduledStart, previousEnd: page.scheduledEnd)
    }

    /// A page dropped on an hour: the schedule moves, and the notice offers the old one back. While
    /// that notice is up, moving the same page again keeps the date it had before the first move.
    public func schedule(
        pageId: String, title: String, start: String, end: String?,
        previousStart: String?, previousEnd: String?
    ) async {
        guard let workspace else { return }
        do {
            _ = try await workspace.setPageSchedule(
                pageId: pageId, scheduledStart: start, scheduledEnd: end)
            countTime(start)
            land(.moved)
            await refresh()
            let name = title.isEmpty ? String(localized: "Untitled") : title
            let words = MoveWords.page(from: previousStart, start: start, end: end, today: DayLabel.today())
            let lastMove = notice?.movedFrom
            let isMovedAgain = lastMove?.pageId == pageId
            let previous =
                isMovedAgain
                ? lastMove
                : PreviousDate(pageId: pageId, start: previousStart, end: previousEnd, rule: nil, canPutBack: true)
            notice = Notice(
                String(localized: "“\(name)” \(words)"),
                action: undoDates([previous].compactMap { $0 }),
                movedFrom: previous)
        } catch {
            fail("change the date", error, id: pageId)
        }
    }

    /// The one-sentence line under a title. An empty string takes it away.
    public func setSubtitle(pageId: String, to subtitle: String) async {
        guard let workspace else { return }
        let edit = PageEdit(subtitle: subtitle)
        await untilWritten {
            do {
                _ = try await workspace.updatePage(id: pageId, edit: edit)
                unsaved.saved(edit, for: pageId)
                await refresh()
            } catch {
                holdUnsaved(edit, pageId: pageId)
                fail("save the subtitle", error, id: pageId)
            }
        }
    }

    public struct ViewCounts: Equatable {
        public var today = 0
        public var upcoming = 0
        public var inbox = 0
        public var folders: [String: Int] = [:]
    }

    /// Open pages per view, for the switcher, as last read: it opens on these rather than on none.
    public private(set) var viewCounts = ViewCounts()

    /// Read when the switcher opens rather than on every refresh.
    public func readViewCounts() async {
        guard let workspace else { return }
        do {
            let counted = try await workspace.viewCounts()
            viewCounts = ViewCounts(
                today: Int(counted.today), upcoming: Int(counted.upcoming), inbox: Int(counted.inbox),
                folders: counted.folders.mapValues(Int.init))
        } catch {
            // Logged, not shown: the switcher still works on the counts it has.
            logQuietly("count the pages in each view", error)
        }
    }

    /// Replace a page's tags. Whole-list rather than add/remove: tags are one JSON column plus a
    /// join table the writer keeps in step, so "remove one" would be a read-modify-write two quick
    /// edits could interleave and lose.
    ///
    /// Blank entries are dropped and the leading `#` is optional, as in quick add. Returns whether it took.
    @discardableResult
    public func setTags(pageId: String, to tags: [String]) async -> Bool {
        guard let workspace else { return false }
        let cleaned =
            tags
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .map { $0.hasPrefix("#") ? String($0.dropFirst()) : $0 }
            .filter { !$0.isEmpty }
        do {
            _ = try await workspace.updatePage(id: pageId, edit: PageEdit(tags: cleaned))
            await refresh()
            return true
        } catch {
            fail("change the tags", error, id: pageId)
            return false
        }
    }

    /// What a page repeats as, and whether this app may change it. Fetched on demand: a rule row
    /// per listed page would be a join on every refresh for a field almost no row uses.
    public func pageRepeat(for pageId: String) async -> PageRepeat? {
        guard let workspace else { return nil }
        do {
            return try await workspace.pageRepeat(pageId: pageId)
        } catch {
            fail("read how the page repeats", error, id: pageId)
            return nil
        }
    }

    /// How a page repeats, in words. Nil for one that doesn't.
    func repeatLabel(of page: PageFacts) -> RepeatLabel? {
        let unnamed = String(localized: "Repeats")
        return page.isRecurring ? repeatLabels[page.id] ?? RepeatLabel(short: unnamed, full: unnamed) : nil
    }

    /// Make a page repeat, or change how it does. Returns whether it took, so a sheet knows whether
    /// to close. The workspace refuses a page with no date, a rule it cannot represent, and one a
    /// calendar owns, each with a sentence worth showing.
    @discardableResult
    public func setRepeat(pageId: String, to value: Repeat) async -> Bool {
        guard let workspace else { return false }
        do {
            try await workspace.setPageRepeat(pageId: pageId, pattern: value)
            await refresh()
            return true
        } catch {
            fail("make the page repeat", error, id: pageId)
            return false
        }
    }

    /// Make a page Quick Add just created repeat by the rule its chips showed.
    func startRepeating(pageId: String, rrule: String, schedule: PageSchedule) async {
        guard let workspace else { return }
        do {
            try await workspace.setRecurrence(
                pageId: pageId, rrule: rrule, scheduledStart: schedule.start, scheduledEnd: schedule.end,
                timezone: TimeZone.current.identifier)
            await refresh()
        } catch {
            fail("make the page repeat", error, id: pageId)
        }
    }

    /// Stop a page repeating. The page stays, on the date it was last on.
    @discardableResult
    public func removeRepeat(pageId: String) async -> Bool {
        guard let workspace else { return false }
        do {
            try await workspace.removePageRepeat(pageId: pageId)
            await refresh()
            return true
        } catch {
            fail("stop the page repeating", error, id: pageId)
            return false
        }
    }

    /// Take a page's date away. Used where the page can't be repeating, as the Undo of a first date.
    public func clearDate(pageId: String) async {
        guard let workspace else { return }
        do {
            _ = try await workspace.clearPageSchedule(pageId: pageId)
            await refresh()
        } catch {
            fail("clear the date", error, id: pageId)
        }
    }

    /// No date: take a page's date away, and stop a repeating page repeating first.
    /// The notice offers the date and any repeat back. The date is read fresh, since a calendar block
    /// carries its own rather than the series' first, and Undo starts the series from what it's given.
    func clearDate(_ page: PageFacts) async {
        guard let workspace else { return }
        let previous: PreviousDate
        do {
            let head = try await workspace.getPage(id: page.id)
            previous = await previousDate(
                pageId: page.id, start: head.scheduledStart, end: head.scheduledEnd, isRecurring: page.isRecurring)
        } catch {
            fail("clear the date", error, id: page.id)
            return
        }

        do {
            if page.isRecurring {
                try await workspace.removePageRepeat(pageId: page.id)
            }
            _ = try await workspace.clearPageSchedule(pageId: page.id)
            await refresh()
        } catch {
            await refresh()
            fail("clear the date", error, id: page.id)
            return
        }

        let name = page.title.isEmpty ? String(localized: "Page") : "“\(page.title)”"
        notice = Notice(
            page.isRecurring
                ? String(localized: "\(name) no longer repeats or has a date")
                : String(localized: "\(name) no longer has a date"),
            action: undoDates([previous]))
    }

    /// The date a page had before a change, and how it repeated, for the change's Undo.
    fileprivate struct PreviousDate {
        let pageId: String
        let start: String?
        let end: String?
        let rule: Repeat?
        /// False for a repeat the picker can't hold, or one that couldn't be read.
        let canPutBack: Bool
    }

    private func previousDate(
        pageId: String, start: String?, end: String?, isRecurring: Bool
    ) async -> PreviousDate {
        var rule: Repeat?
        if isRecurring {
            // Read only to offer the way back, so a failure costs the Undo and nothing else.
            do {
                if case .editable(let editable, _) = try await workspace?.pageRepeat(pageId: pageId) {
                    rule = editable
                }
            } catch {
                logQuietly("read the rule to offer an undo", error, id: pageId)
            }
        }

        return PreviousDate(
            pageId: pageId, start: start, end: end, rule: rule, canPutBack: !isRecurring || rule != nil)
    }

    /// Undo for pages whose dates changed together. Nil unless every one of them can go back: an
    /// Undo that returned some and not others would read as having worked.
    private func undoDates(_ dates: [PreviousDate]) -> Notice.Action? {
        guard !dates.isEmpty, dates.allSatisfy(\.canPutBack) else { return nil }

        return Notice.Action(title: String(localized: "Undo")) { [weak self] in
            await self?.putBack(dates)
        }
    }

    private func putBack(_ dates: [PreviousDate]) async {
        guard let workspace else { return }
        for date in dates {
            do {
                if let start = date.start {
                    _ = try await workspace.setPageSchedule(
                        pageId: date.pageId, scheduledStart: start, scheduledEnd: date.end)
                } else {
                    _ = try await workspace.clearPageSchedule(pageId: date.pageId)
                }
                if let rule = date.rule {
                    try await workspace.setPageRepeat(pageId: date.pageId, pattern: rule)
                }
            } catch {
                fail("put a page’s date back", error, id: date.pageId)
            }
        }
        await refresh()
    }

    /// Set a page's priority, or take it away with `nil`. Stored low value first: 1 urgent through
    /// 4 low, 0 none. The naming runs opposite to the number, so the mapping lives in one place,
    /// and clearing says 0 out loud because `PageEdit.priority` uses nil for "leave it alone".
    public func setPriority(pageId: String, priority: Priority?) async {
        guard let workspace else { return }
        let stored: Int64
        switch priority {
        case .urgent: stored = 1
        case .high: stored = 2
        case .medium: stored = 3
        case .low: stored = 4
        case nil: stored = 0
        }
        do {
            _ = try await workspace.updatePage(id: pageId, edit: PageEdit(priority: stored))
            await refresh()
        } catch {
            fail("change the priority", error, id: pageId)
        }
    }

    /// Create whatever a quick-add line asks for, one page, several or a recurring one. Parsed in
    /// Rust by the code the desktop's parser is graded against. `reference` is passed explicitly
    /// rather than read from the clock, so a line typed at 23:59 cannot resolve against a different
    /// day than the one shown. `content` replaces the body the line's `//` gave, so it must already
    /// hold that.
    public func createFromQuickAdd(
        _ line: String,
        reference: Date = Date(),
        folderId: String? = nil,
        content: String? = nil
    ) async -> [Page] {
        // A line typed in the moment after launch, before the workspace has opened, waits for it
        // rather than being dropped.
        await ensureStarted()
        guard let workspace else { return [] }
        do {
            let created = try await workspace.createFromQuickAdd(
                input: line,
                reference: Self.wallClock(reference),
                folderId: folderId,
                timezone: TimeZone.current.identifier,
                content: content
            )
            invitesFirstPage = false
            await countReminder(addedWith: created)
            await refresh()
            noticeIfOutOfView(created)
            return created
        } catch {
            fail("add the page", error)
            return []
        }
    }

    /// Say where a new undated page went when it did not land in front of the user: adding "buy
    /// milk" on Today files it in the Inbox and nothing on screen changes, which reads as failure.
    /// Silent when the page landed in the current view. Quick add says where a dated one landed.
    private func noticeIfOutOfView(_ created: [Page]) {
        guard let first = created.first, first.scheduledStart == nil,
            !pages.contains(where: { $0.id == first.id })
        else { return }

        let destination: Scope
        if let folderId = first.folderId, let folder = folders.first(where: { $0.id == folderId }) {
            destination = .folder(id: folder.id, name: folder.name)
        } else {
            destination = .inbox
        }
        let count = created.count
        notice = Notice(
            count == 1
                ? String(localized: "Added to \(destination.title)")
                : String(localized: "Added \(count) pages to \(destination.title)"),
            action: Notice.Action(title: String(localized: "View")) { [weak self] in
                self?.scope = destination
            })
    }

    /// A `Date` as the wall-clock string the workspace speaks. Fixed format and locale with no
    /// timezone conversion: the stored value is a wall clock and `Date` an instant. `nonisolated`
    /// because it reads nothing from the store, and callers are not main-actor bound.
    nonisolated static func wallClock(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        return formatter.string(from: date)
    }

    /// Tick or untick a page. One call whatever the kind of page: the routing lives in Rust because
    /// the two operations behind this checkbox look identical at the call site and one is
    /// destructive (setting `status` on a recurring head ends the series; completing an occurrence
    /// clones and advances the head). Deciding here from `pages` would be wrong for a widget action
    /// or App Intent completing a page it never listed.
    public func setStatus(pageId: String, done: Bool) async {
        guard let workspace else { return }
        if !done, let held = heldTicks[pageId] {
            heldTicks[pageId] = nil
            comingBack[pageId] = nil
            showStatus("not_started", of: pageId)
            if let date = held.date {
                await reopen([FinishedPage(pageId: pageId, occurrenceDate: date)])
                return
            }
        }

        do {
            let listed = pages.first { $0.id == pageId }.map { (isRecurring: $0.isRecurring, start: $0.scheduledStart) }
            let page: (isRecurring: Bool, start: String?)
            if let listed {
                page = listed
            } else {
                let read = try await workspace.getPage(id: pageId)
                page = (read.isRecurring, read.scheduledStart)
            }

            guard done else {
                if !page.isRecurring { showStatus("not_started", of: pageId) }
                try await workspace.setPageStatus(pageId: pageId, done: false)
                await refresh()
                return
            }

            if page.isRecurring {
                try await workspace.setPageStatus(pageId: pageId, done: true)
                await showDateDone(pageId: pageId, date: page.start.map { String($0.prefix(10)) }, start: page.start)
                return
            }

            // Optimistic, but only for a plain page: a repeating one advances its head and adds a
            // completed clone, so there is nothing honest to show before the write lands.
            let tick = hold(pageId, date: nil, start: page.start)
            try await workspace.setPageStatus(pageId: pageId, done: true)
            noteTick()
            await landFinish(of: page.start, tick: tick)
            await waitOut(tick)
            await takeOutTicked(pageId, tick)
        } catch {
            heldTicks[pageId] = nil
            fail(done ? "complete the page" : "reopen the page", error, id: pageId)
            await refresh()
        }
    }

    private func showStatus(_ status: String, of pageId: String) {
        sections = sections.map { section in
            guard section.pages.contains(where: { $0.id == pageId }) else { return section }
            let updated = section.pages.map { page -> PageSummary in
                guard page.id == pageId else { return page }
                var copy = page
                copy.status = status
                return copy
            }
            return Section(id: section.id, title: section.title, pages: updated)
        }
    }

    /// Ticked repeating pages whose rows are on their way out of the list, and when each is next due.
    private(set) var comingBack: [String: String] = [:]

    /// A repeating page's tick, for the open page to say which date is done.
    struct DateCompletion: Equatable {
        let pageId: String
        let date: String
        /// How many dates it finished.
        let count: Int
        let next: String
    }

    /// Nil until a tick, and after one that finished its series.
    private(set) var lastCompletion: DateCompletion?

    /// A repeating page's tick, shown once its date is written, then its next date. A row that leaves
    /// the list says when it is back. On Upcoming that is a page whose next date is past the days shown.
    private func showDateDone(pageId: String, date: String?, start: String?, count: Int = 1) async {
        guard let workspace else { return }
        let tick = hold(pageId, date: date, start: start)
        noteTick()
        await landFinish(of: start, tick: tick)

        do {
            let isListed = pages.contains { $0.id == pageId }
            let leaves = isListed ? try await leavesTheList(pageId, workspace) : false
            if leaves {
                let today = DayLabel.today()
                let next = try await nextDate(of: pageId, workspace)
                // An overdue page can still be due today, and its row stays.
                if let next, String(next.prefix(10)) > today, isHeld(pageId, by: tick) {
                    comingBack[pageId] = DayLabel.comesBack(next, today: today)
                }
            }
        } catch {
            // The date is done; only its row's word on when it is back is missing.
            logQuietly("read when the page comes back", error, id: pageId)
        }

        await waitOut(tick)
        guard isHeld(pageId, by: tick) else { return }

        await readCompleted()
        guard isHeld(pageId, by: tick) else { return }

        heldTicks[pageId] = nil
        await refresh()
        comingBack[pageId] = nil
        await sayWhatIsNext(pageId: pageId, date: date, count: count)
    }

    private func leavesTheList(_ pageId: String, _ workspace: Workspace) async throws -> Bool {
        switch scope {
        case .today: return true
        case .upcoming:
            let days = try await workspace.listUpcoming()
            return !days.contains { day in day.pages.contains { $0.id == pageId } }
        case .inbox, .folder: return false
        }
    }

    /// Nil once a repeating page has no date left.
    private func nextDate(of pageId: String, _ workspace: Workspace) async throws -> String? {
        let page = try await workspace.getPage(id: pageId)
        let isSeriesOpen = page.isRecurring && !page.pageStatus.isClosed

        return isSeriesOpen ? page.scheduledStart : nil
    }

    /// Tells the open page and VoiceOver where a ticked repeating page went, VoiceOver in the words its
    /// row shows as it leaves.
    private func sayWhatIsNext(pageId: String, date: String?, count: Int) async {
        guard let workspace else { return }
        do {
            let page = try await workspace.getPage(id: pageId)
            guard page.isRecurring else { return }

            let next = page.pageStatus.isClosed ? nil : page.scheduledStart
            lastCompletion =
                if let date, let next {
                    DateCompletion(pageId: pageId, date: date, count: count, next: next)
                } else {
                    nil
                }
            let spoken =
                next.map { String(localized: "Done. \(DayLabel.comesBack($0, today: DayLabel.today()))") }
                ?? String(localized: "Done")
            FeedbackRecord.note(spoken, in: .spoken)
            AccessibilityNotification.Announcement(spoken).post()
        } catch {
            logQuietly("read when the page comes back", error, id: pageId)
        }
    }

    /// One tick, from its tap. In a run of them each has a hold of its own.
    struct Tick: Equatable {
        let number: Int
        let began: ContinuousClock.Instant
        /// The date finished on a repeating page, which unticking puts back.
        let date: String?
        let start: String?
    }

    /// Pages ticked and still showing it where they were ticked, whatever has been read since.
    private(set) var heldTicks: [String: Tick] = [:]

    private var lastTick = 0

    private func beginTick(date: String? = nil, start: String? = nil) -> Tick {
        lastTick += 1
        return Tick(number: lastTick, began: .now, date: date, start: start)
    }

    private func hold(_ pageId: String, date: String?, start: String?) -> Tick {
        let tick = beginTick(date: date, start: start)
        heldTicks[pageId] = tick
        showStatus("done", of: pageId)
        return tick
    }

    private func isHeld(_ pageId: String, by tick: Tick) -> Bool { heldTicks[pageId] == tick }

    /// Leaves a ticked row where it is until its check is drawn, as the desktop does.
    private func waitOut(_ tick: Tick) async {
        try? await Task.sleep(until: tick.began + .seconds(TickMoment.hold), clock: .continuous)
    }

    /// What a box shows for a page read before its tick: done while the tick is held. A repeating
    /// page is on the calendar once for each date, and only the ticked one is done.
    func shownStatus(of pageId: String, start: String?, stored: PageStatus) -> PageStatus {
        guard let tick = heldTicks[pageId] else { return stored }

        let isTickedDate = tick.date == nil || start == nil || start == tick.start
        return isTickedDate ? .done : stored
    }

    private var lastTickOnToday: ContinuousClock.Instant?

    private func noteTick() {
        guard scope == .today else { return }

        lastTickOnToday = .now
    }

    /// Whether a tick on Today is what emptied it, for an empty screen that is only now appearing.
    /// The desktop's limit: a second later, whatever changed was something else.
    var hasJustTickedToday: Bool {
        guard let lastTickOnToday else { return false }

        return lastTickOnToday.duration(to: .now) < .seconds(1 + TickMoment.hold)
    }

    // MARK: - Several pages at once

    /// Finish every selected page. The batch verbs exist for select mode and use the same workspace
    /// call as the single verb, so a repeating page still advances; the list re-reads once at the
    /// end. A page already done or skipped is left out, or Undo would reopen it.
    public func completePages(_ pages: [PageSummary]) async {
        guard let workspace else { return }
        let tick = beginTick()
        var finished: [FinishedPage] = []
        var anyFailed = false
        for page in pages where !page.pageStatus.isClosed {
            do {
                // Read fresh, since it's the date the workspace is about to complete.
                let date = page.isRecurring ? try await workspace.getPage(id: page.id).scheduledStart : nil
                try await workspace.setPageStatus(pageId: page.id, done: true)
                finished.append(FinishedPage(pageId: page.id, occurrenceDate: date.map { String($0.prefix(10)) }))
            } catch {
                anyFailed = true
                fail("complete a page", error, id: page.id)
            }
        }
        await refresh()
        guard !finished.isEmpty else { return }

        if !anyFailed { await landFinish(of: pages.compactMap(\.scheduledStart).min(), tick: tick) }

        notice = Notice(
            finished.count == 1
                ? String(localized: "Completed 1 page")
                : String(localized: "Completed \(finished.count) pages"),
            action: undoClosing(finished))
    }

    /// Skip every open page of a selection. A repeating page skips one date and never asks how far
    /// back to go, since the question has room for one page.
    public func skipPages(_ pages: [PageSummary]) async {
        guard let workspace else { return }
        var skipped: [FinishedPage] = []
        for page in pages where PageFacts(page).canSkip {
            do {
                let date = try await workspace.skipPage(pageId: page.id)
                skipped.append(FinishedPage(pageId: page.id, occurrenceDate: date))
            } catch {
                fail("skip a page", error, id: page.id)
            }
        }
        await refresh()
        guard !skipped.isEmpty else { return }

        land(.moved)
        notice = Notice(
            skipped.count == 1
                ? String(localized: "Skipped 1 page")
                : String(localized: "Skipped \(skipped.count) pages"),
            action: undoClosing(skipped))
    }

    /// Let one page that doesn't repeat go. It stays under Completed, and Undo reopens it.
    func skip(_ page: PageFacts) async {
        guard let workspace else { return }
        do {
            let date = try await workspace.skipPage(pageId: page.id)
            land(.moved)
            await refresh()
            noticeSkipped(page, [FinishedPage(pageId: page.id, occurrenceDate: date)])
        } catch {
            fail("skip the page", error, id: page.id)
        }
    }

    /// Skip this date of a series, and every open day before today when `backlog` holds them.
    func skipDates(of page: PageFacts, andBacklog backlog: [String]) async {
        guard let workspace, let date = page.occurrenceDate, let start = page.scheduledStart else { return }
        var skipped: [String] = []
        do {
            let first = try await workspace.skipRecurringOccurrence(
                pageId: page.id,
                occurrence: Occurrence(originalDate: date, scheduledStart: start, scheduledEnd: page.scheduledEnd))
            if let first { skipped.append(first) }
            skipped += try await workspace.skipOccurrencesToToday(
                pageId: page.id, maxSteps: UInt32(backlog.count))
            land(.moved)
        } catch {
            fail("skip a date of the page", error, id: page.id)
        }
        await refresh()
        guard !skipped.isEmpty else { return }

        noticeSkipped(page, skipped.map { FinishedPage(pageId: page.id, occurrenceDate: $0) })
    }

    private func noticeSkipped(_ page: PageFacts, _ skipped: [FinishedPage]) {
        let title = page.title.isEmpty ? String(localized: "Untitled") : page.title
        notice = Notice(
            skipped.count == 1
                ? String(localized: "Skipped “\(title)”")
                : String(localized: "Skipped \(skipped.count) dates of “\(title)”"),
            action: undoClosing(skipped))
    }

    private func undoClosing(_ closed: [FinishedPage]) -> Notice.Action {
        Notice.Action(title: String(localized: "Undo")) { [weak self] in
            await self?.reopen(closed)
        }
    }

    private struct FinishedPage {
        let pageId: String
        /// The one date finished or skipped on a repeating page. Reopening the page itself would take
        /// back its newest closed date, which can be a later one ticked on the calendar.
        let occurrenceDate: String?
    }

    private func reopen(_ finished: [FinishedPage]) async {
        guard let workspace else { return }
        for page in finished {
            do {
                if let date = page.occurrenceDate {
                    try await workspace.uncompleteRecurringOccurrence(pageId: page.pageId, occurrenceDate: date)
                } else {
                    try await workspace.setPageStatus(pageId: page.pageId, done: false)
                }
            } catch {
                fail("reopen a page", error, id: page.pageId)
            }
        }
        await refresh()
    }

    /// Put every selected page on a day, or take its date away. Pages a calendar owns, and
    /// repeating pages sent to a day, are left alone and counted: the workspace would refuse
    /// both, and "3 moved, 1 left" beats an error about the one. No date ends a repeating page's
    /// repeat and clears it too.
    public func schedulePages(_ pages: [PageSummary], to day: String?) async {
        guard let workspace, !pages.isEmpty else { return }
        var previous: [PreviousDate] = []
        var kept = 0
        for page in pages {
            guard !page.scheduleLocked, day == nil || !page.isRecurring else {
                kept += 1
                continue
            }
            let before = await previousDate(
                pageId: page.id, start: page.scheduledStart, end: page.scheduledEnd, isRecurring: page.isRecurring)
            do {
                if day == nil, page.isRecurring {
                    try await workspace.removePageRepeat(pageId: page.id)
                }
                if let day {
                    let moved = ScheduleShift.move(start: page.scheduledStart, end: page.scheduledEnd, toDay: day)
                    _ = try await workspace.setPageSchedule(
                        pageId: page.id, scheduledStart: moved.start, scheduledEnd: moved.end)
                    countTime(moved.start)
                } else {
                    _ = try await workspace.clearPageSchedule(pageId: page.id)
                }
                previous.append(before)
            } catch {
                fail(day == nil ? "clear a page’s date" : "change a page’s date", error, id: page.id)
            }
        }
        await refresh()
        let moved = previous.count
        guard moved > 0 || kept > 0 else { return }
        notice = Notice(
            SelectedDates.notice(changed: moved, leftAlone: kept, toADay: day != nil), action: undoDates(previous))
    }

    /// Give pages one priority from a menu, nil for none, with one way back to each page's own.
    func changePriority(of pages: [PageFacts], to priority: PagePriority?) async {
        guard let workspace else { return }
        let stored = priority?.stored ?? 0
        var changed: [PageFacts] = []

        for page in pages where page.priority != stored {
            do {
                _ = try await workspace.updatePage(id: page.id, edit: PageEdit(priority: stored))
                changed.append(page)
            } catch {
                fail("change the priority", error, id: page.id)
            }
        }

        await refresh()
        guard !changed.isEmpty else { return }

        let name = priority.map { String(localized: "\($0.name) priority") } ?? String(localized: "No priority")
        notice = Notice(
            changed.count == 1
                ? String(localized: "Set to \(name)")
                : String(localized: "Set \(changed.count) pages to \(name)"),
            action: Notice.Action(title: String(localized: "Undo")) { [weak self, changed] in
                await self?.returnToPriorities(changed)
            })
    }

    /// Give pages back the priority these facts, read before a change, say they had.
    private func returnToPriorities(_ pages: [PageFacts]) async {
        guard let workspace else { return }

        for page in pages {
            do {
                _ = try await workspace.updatePage(id: page.id, edit: PageEdit(priority: page.priority))
            } catch {
                fail("put a page’s priority back", error, id: page.id)
            }
        }

        await refresh()
    }

    /// File every selected page into a folder, or the Inbox.
    public func movePages(_ pages: [PageSummary], toFolder folderId: String?) async {
        guard let workspace, !pages.isEmpty else { return }
        var filed: [PageSummary] = []
        var kept = 0
        for page in pages {
            guard !page.scheduleLocked else {
                kept += 1
                continue
            }
            guard page.folderId != folderId else { continue }
            do {
                _ = try await workspace.updatePage(
                    id: page.id,
                    edit: PageEdit(folder: folderId.map { .folder(id: $0) } ?? .inbox))
                filed.append(page)
            } catch {
                fail("move a page", error, id: page.id)
            }
        }
        await refresh()
        let moved = filed.count
        guard moved > 0 || kept > 0 else { return }
        let destination =
            folderId.flatMap { id in folders.first { $0.id == id }?.name }
            ?? String(localized: "Inbox")
        let tail =
            kept > 0 ? " " + String(localized: "(\(kept) from a calendar, left alone)") : ""
        let verb =
            moved == 1
            ? String(localized: "Moved 1 page to \(destination)")
            : String(localized: "Moved \(moved) pages to \(destination)")
        let undo =
            filed.isEmpty
            ? nil
            : Notice.Action(title: String(localized: "Undo")) { [weak self, filed] in
                await self?.returnToFolders(filed)
            }
        notice = Notice(verb + tail, action: undo)
    }

    /// File pages back where these rows, read before a move, say they were.
    private func returnToFolders(_ pages: [PageSummary]) async {
        guard let workspace else { return }
        for page in pages {
            do {
                _ = try await workspace.updatePage(
                    id: page.id,
                    edit: PageEdit(folder: page.folderId.map { .folder(id: $0) } ?? .inbox))
            } catch {
                fail("move a page back", error, id: page.id)
            }
        }
        await refresh()
    }

    /// Trash every selected page, with one way back for all of them.
    public func trashPages(ids: [String]) async {
        guard let workspace, !ids.isEmpty else { return }
        var trashed: [String] = []
        for id in ids {
            do {
                try await workspace.trashPage(id: id)
                trashed.append(id)
            } catch {
                fail("delete a page", error, id: id)
            }
        }
        await refresh()
        guard !trashed.isEmpty else { return }
        notice = Notice(
            trashed.count == 1
                ? String(localized: "Deleted 1 page")
                : String(localized: "Deleted \(trashed.count) pages"),
            action: Notice.Action(title: String(localized: "Undo")) { [weak self] in
                guard let self, let workspace = self.workspace else { return }
                for id in trashed {
                    do {
                        try await workspace.restorePage(id: id)
                    } catch {
                        self.fail("restore a page", error, id: id)
                    }
                }
                await self.refresh()
            })
    }

    /// Move everything overdue onto today, saying what it did through `notice` with the way back
    /// attached. The sentence names what stayed behind (a calendar's page), or a reader would
    /// believe the section cleared.
    ///
    /// Which pages are overdue is decided by the workspace, since the list on screen can be stale
    /// and a bulk write keyed on it moves pages the reader can no longer see.
    public func moveOverdueToToday() async {
        guard let workspace else { return }
        do {
            let result = try await workspace.moveOverdueToToday(
                timezone: TimeZone.current.identifier)
            let moved = result.moved
            if !moved.isEmpty { land(.moved) }
            await refresh()
            notice = Notice(
                result.label,
                action: moved.isEmpty ? nil : undoOverdueMoveAction(moved))
        } catch {
            fail("move the overdue pages to today", error)
        }
    }

    private func undoOverdueMoveAction(_ moved: [MovedPage]) -> Notice.Action {
        Notice.Action(title: String(localized: "Undo")) { [weak self] in
            await self?.undoOverdueMove(moved)
        }
    }

    /// Put a bulk move back.
    public func undoOverdueMove(_ moved: [MovedPage]) async {
        guard let workspace, !moved.isEmpty else { return }
        do {
            let restored = try await workspace.undoOverdueMove(moved: moved)
            await refresh()
            if restored < moved.count { fail("undo the move", PagesNotPutBack()) }
        } catch {
            fail("undo the move", error)
        }
    }

    // MARK: - One occurrence at a time

    /// The earlier dates of this page's series that are still open, oldest first, with
    /// anything already resolved taken out. Empty means acting on this one needs no question.
    func backlog(behind page: PageFacts) async -> [String] {
        guard let workspace, let date = page.occurrenceDate else { return [] }
        do {
            return try await workspace.occurrenceBacklog(
                pageId: page.id, occurrenceDate: date)
        } catch {
            // A question that cannot be asked is not worth an alert: the caller acts on the one
            // occurrence.
            logQuietly("read the earlier occurrences", error, id: page.id)
            return []
        }
    }

    /// Delete one date of a repeating page, the head's own included, which leaves no page behind: the
    /// series goes on from its next date and Undo puts the date back.
    func deleteDate(of page: PageFacts) async {
        guard let workspace, let date = page.occurrenceDate else { return }
        let pageId = page.id
        let title = page.title.isEmpty ? String(localized: "Untitled") : page.title
        do {
            let deleted = try await workspace.deleteOccurrences(pageId: pageId, dates: [date])
            await refresh()
            guard !deleted.isEmpty else { return }
            notice = Notice(
                String(localized: "Deleted this date of “\(title)”"),
                action: Notice.Action(title: String(localized: "Undo")) { [weak self] in
                    await self?.restoreDates(pageId: pageId, dates: deleted)
                })
        } catch {
            fail("delete one date of the page", error, id: pageId)
        }
    }

    private func restoreDates(pageId: String, dates: [String]) async {
        guard let workspace, !dates.isEmpty else { return }
        do {
            try await workspace.restoreOccurrences(pageId: pageId, dates: dates)
            await refresh()
        } catch {
            fail("put back a deleted date", error, id: pageId)
        }
    }

    /// Complete this date of a series and every open day behind it, each as its own finished page.
    func completeOccurrences(_ page: PageFacts, andBacklog backlog: [String]) async {
        guard let workspace, let date = page.occurrenceDate, let start = page.scheduledStart else { return }
        do {
            _ = try await workspace.completeRecurringOccurrence(
                pageId: page.id,
                occurrence: Occurrence(originalDate: date, scheduledStart: start, scheduledEnd: page.scheduledEnd))
            _ = try await workspace.completeOccurrencesToToday(
                pageId: page.id, maxSteps: UInt32(backlog.count))
            await showDateDone(pageId: page.id, date: date, start: start, count: backlog.count + 1)
        } catch {
            fail("complete the occurrence", error, id: page.id)
            await refresh()
        }
    }

    /// Move one date of a repeating page, the head's own included, leaving the rest of the series
    /// where it is. The new wall clock is written in the phone's timezone. No Undo:
    /// on a native series the date becomes a page of its own, which putting back would delete.
    func moveDate(of page: PageFacts, to start: String, end: String?) async {
        guard let workspace, let date = page.occurrenceDate else { return }
        do {
            try await workspace.movePageDate(
                pageId: page.id, originalDate: date, scheduledStart: start, scheduledEnd: end,
                timezone: TimeZone.current.identifier)
            countTime(start)
            land(.moved)
            await refresh()
            let name = page.title.isEmpty ? String(localized: "Untitled") : page.title
            notice = Notice(
                MoveWords.oneDate(
                    of: name, from: page.scheduledStart, start: start, end: end, today: DayLabel.today()))
        } catch {
            fail("move one date of the page", error, id: page.id)
        }
    }

    /// Move every date of a repeating page by moving its first: by as many days as the carried
    /// date moved, at the new time. The first date is read fresh, since a calendar block carries
    /// its own date rather than the series'.
    func moveSeries(_ move: SeriesMove) async {
        guard let workspace, let date = move.page.occurrenceDate else { return }
        do {
            let head = try await workspace.getPage(id: move.page.id)
            guard let headStart = head.scheduledStart else {
                fail("move every date of the page", SeriesWithoutStart(), id: move.page.id)
                return
            }

            let next = ScheduleShift.seriesMove(
                headStart: headStart, originalDate: date, start: move.start, end: move.end)
            _ = try await workspace.setPageSchedule(
                pageId: move.page.id, scheduledStart: next.start, scheduledEnd: next.end)
            countTime(next.start)
            land(.moved)
            await refresh()
            let name = move.page.title.isEmpty ? String(localized: "Untitled") : move.page.title
            notice = Notice(MoveWords.everyDate(of: name, from: move.page.scheduledStart, start: move.start))
        } catch {
            fail("move every date of the page", error, id: move.page.id)
        }
    }

    /// This and following: the series keeps the dates before the moved one, and a copy of the
    /// page repeats on from where it went.
    func splitSeries(_ move: SeriesMove) async {
        guard let workspace, let date = move.page.occurrenceDate else { return }
        do {
            try await workspace.splitPageSeries(
                pageId: move.page.id, originalDate: date, scheduledStart: move.start,
                scheduledEnd: move.end, timezone: TimeZone.current.identifier)
            countTime(move.start)
            land(.moved)
            await refresh()
            let name = move.page.title.isEmpty ? String(localized: "Untitled") : move.page.title
            notice = Notice(MoveWords.following(of: name, from: move.page.scheduledStart, start: move.start))
        } catch {
            fail("move this and the following dates", error, id: move.page.id)
        }
    }

    private struct PagesNotPutBack: LocalizedError {
        var errorDescription: String? { String(localized: "Some pages couldn’t be put back where they were.") }
    }

    private struct SeriesWithoutStart: LocalizedError {
        var errorDescription: String? { String(localized: "The series has no first date to move from.") }
    }

    /// What is in the trash, newest first. Fetched on demand: the trash is opened rarely, so
    /// keeping it live would be paid for on every refresh.
    /// Nil when the trash couldn't be read, which `failure` then says.
    public func trashedPages() async -> [TrashedPage]? {
        await ensureStarted()
        guard let workspace else { return nil }
        do {
            return try await workspace.listTrashedPages()
        } catch {
            fail("open the trash", error)
            return nil
        }
    }

    /// How long the trash keeps a page. Read from the workspace so the sentence
    /// shown to the user cannot drift from the purge that enforces it.
    public var trashRetentionDays: Int64 {
        workspace?.trashRetentionDays() ?? 30
    }

    /// Move a page to the trash, and offer the way back for a few seconds. `title` is what the
    /// notice names: the caller has it, and a lookup here would miss a page not in the current
    /// list.
    public func trash(pageId: String, title: String = "") async {
        guard let workspace else { return }
        do {
            try await workspace.trashPage(id: pageId)
            await refresh()
            let name = title.isEmpty ? String(localized: "page") : "“\(title)”"
            notice = Notice(
                String(localized: "Deleted \(name)"),
                action: Notice.Action(title: "Undo") { [weak self] in
                    await self?.restore(pageId: pageId)
                })
        } catch {
            fail("delete the page", error, id: pageId)
        }
    }

    /// Whether the page came back.
    @discardableResult
    public func restore(pageId: String) async -> Bool {
        guard let workspace else { return false }
        do {
            try await workspace.restorePage(id: pageId)
            await refresh()
            return true
        } catch {
            fail("restore the page", error, id: pageId)
            return false
        }
    }

    /// Restore a page from the trash, and say which list it went back to.
    func restoreFromTrash(_ page: TrashedPage) async {
        let isRestored = await restore(pageId: page.id)
        guard isRestored else { return }

        let name = page.title.isEmpty ? String(localized: "Untitled") : page.title
        let folder = page.folderName ?? String(localized: "Inbox")
        notice = Notice(String(localized: "Restored “\(name)” to \(folder)"))
    }

    /// Destroy one trashed page. There is no undo, so the trash asks first.
    public func deleteForever(pageId: String) async {
        guard let workspace else { return }
        do {
            try await workspace.deleteTrashedPage(id: pageId)
        } catch {
            fail("delete the page forever", error, id: pageId)
        }
    }

    /// Destroy every trashed page a calendar doesn't hold. The count, never a title, is logged, so
    /// a later "where did my pages go" can be answered.
    public func emptyTrash() async {
        guard let workspace else { return }
        do {
            let destroyed = try await workspace.emptyTrash()
            Self.log.notice("trash emptied: \(destroyed, privacy: .public) page(s) destroyed")
        } catch {
            fail("empty the trash", error)
        }
    }

    /// The document schema this build writes.
    ///
    /// A page whose `contentSchemaVersion` exceeds this must be opened
    /// read-only: saving would re-serialise through an older schema and
    /// silently drop node types this build cannot represent.
    public var contentSchemaVersion: Int64 {
        workspace?.contentSchemaVersion() ?? 0
    }

    public func canEdit(_ page: Page) -> Bool {
        page.contentSchemaVersion <= contentSchemaVersion
    }
}
