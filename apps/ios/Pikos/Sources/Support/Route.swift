import Observation
import PikosCore
import PikosSupport
import SwiftUI
import os

/// Where the app is, and what an incoming link asks it to do.
///
/// `pikos://` links arrive from notifications, widgets, App Intents and the
/// share sheet. The grammar is shared with the desktop app — parsed by the same
/// Rust code, so a link that works on one works on the other.
@MainActor
@Observable
final class Route {
    /// One router for the process, shared because App Intents reach it through
    /// `AppDependencyManager`, registered before any view exists. `nonisolated` because the
    /// manager's factory is `@Sendable`, and under strict concurrency a main-actor static can't be
    /// read there. The reference is immutable and every member stays main-actor isolated, so a caller
    /// off the main actor can hold the router but not move it. The initialiser is `nonisolated` for
    /// the same reason.
    nonisolated static let shared = Route()

    nonisolated init() {}

    private static let log = Logger(subsystem: "app.pikos", category: "links")

    /// Which half of the desktop's right-hand panel fills the phone: the pages, or the calendar.
    enum Pane: String, Hashable {
        case list
        case week
    }

    enum Destination: Hashable {
        /// `showing` is what the row or block it was opened from said, for its header to draw before the
        /// page is read. Nil for a page opened from a link.
        case page(String, from: PageSource? = nil, showing: PageFacts? = nil)
        case search(SearchDraft)

        var pageId: String? {
            guard case .page(let id, _, _) = self else { return nil }
            return id
        }
    }

    /// What one search holds. Kept with its place in the stack, since the screen is built again when an
    /// iPad's window changes shape.
    @Observable
    final class SearchDraft: Hashable {
        var query: String
        var tokens: [SearchToken] = []
        var showsCompleted = false
        /// Whether the field has taken the keyboard, which it does only as search first opens.
        var hasActivated = false

        init(query: String = "") {
            self.query = query
        }

        nonisolated static func == (left: SearchDraft, right: SearchDraft) -> Bool { left === right }

        nonisolated func hash(into hasher: inout Hasher) {
            hasher.combine(ObjectIdentifier(self))
        }
    }

    var pane: Pane = .list

    /// One stack for the whole app, held here so a deep link, widget tap or App Intent can push
    /// from outside it.
    var path: [Destination] = [] {
        didSet { readPageIds.formIntersection(path.compactMap(\.pageId)) }
    }

    /// The pages in the stack whose screens have read them. What a row said of one is out of date from
    /// then on, and a screen built again, as when an iPad's window changes shape, must not go back to it.
    @ObservationIgnored private var readPageIds: Set<String> = []

    func hasRead(page id: String) -> Bool { readPageIds.contains(id) }

    func didRead(page id: String) { readPageIds.insert(id) }

    var isQuickAddPresented = false {
        didSet {
            guard isQuickAddPresented != oldValue else { return }

            if isQuickAddPresented {
                Waiting.startedPage()
            } else {
                Waiting.dropped(.startPage)
            }
        }
    }
    /// Text to open quick add with, from a `pikos://quick-add?text=…` link.
    /// Cleared when the sheet closes so the next manual open starts empty.
    var quickAddPrefill = ""
    /// A time to open quick add already scheduled for, from a long press on
    /// an empty calendar slot. Cleared with the text, for the same reason.
    var quickAddPrefillDate: Date?
    /// How long the page runs from that time, when the slot was dragged out rather than pressed.
    var quickAddPrefillMinutes: Int?

    struct QuickAddDraft: Codable, Equatable {
        static let file = KeptFile<QuickAddDraft>(name: "quick-add-draft.json")

        var line = ""
        /// The editor's Tiptap JSON, nil until something is written in it.
        var document: String?
        /// Nil in a draft kept by a version that didn't keep them.
        var picks: QuickAddPicks?

        init(line: String = "", document: String? = nil, picks: QuickAddPicks? = nil) {
            self.line = line
            self.document = document
            self.picks = picks
        }

        private enum CodingKeys: String, CodingKey {
            case line, document, picks
        }

        /// Kept by versions whose Quick Add had a subtitle.
        private enum OlderKeys: String, CodingKey {
            case subtitle
        }

        init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            line = try values.decode(String.self, forKey: .line)
            document = try values.decodeIfPresent(String.self, forKey: .document)
            picks = try values.decodeIfPresent(QuickAddPicks.self, forKey: .picks)

            let older = try decoder.container(keyedBy: OlderKeys.self)
            let subtitle = try older.decodeIfPresent(String.self, forKey: .subtitle) ?? ""
            guard !subtitle.isEmpty else { return }

            let firstLine = plainTextToDocument(text: subtitle)
            document = document.flatMap { PageDocument.appending($0, to: firstLine) } ?? firstLine
        }
    }

    /// The chips set by hand, each nil when it was left to the words.
    struct QuickAddPicks: Codable, Equatable {
        /// A pick, whose nil value is the chip's own "none".
        struct Pick<Value: Codable & Equatable & Sendable>: Codable, Equatable {
            var value: Value?
        }

        var schedule: Pick<PageSchedule>?
        var rrule: Pick<String>?
        /// As `PagePriority` stores it.
        var priority: Pick<Int64>?
        var folderId: Pick<String>?
        var tags: [String] = []
        var droppedTags: [String] = []
    }

    /// The view quick add was opened from, which a line that says nothing else lands in, so the page
    /// added is in the view it was added from.
    struct QuickAddContext {
        var day: String?
        var filing: Filing = .asSettings

        enum Filing {
            /// The default folder from settings, for a view that is not about a folder.
            case asSettings
            /// No folder, whatever the default: a page added to the Inbox stays in it.
            case inbox
            case folder(String)
        }

        init(day: String? = nil, filing: Filing = .asSettings) {
            self.day = day
            self.filing = filing
        }

        /// Upcoming begins today, so a page added there is dated today to be in it. With the
        /// calendar on screen beside the list, Today and Upcoming date it to the calendar's day
        /// instead, the day being looked at; the Inbox and a folder leave it undated.
        init(scope: WorkspaceStore.Scope, day: String? = nil, calendarDay: String? = nil) {
            switch scope {
            case .today, .upcoming: self.init(day: day ?? calendarDay ?? DayLabel.today())
            case .inbox: self.init(day: day, filing: .inbox)
            case .folder(let id, _): self.init(day: day, filing: .folder(id))
            }
        }
    }

    var quickAddContext = QuickAddContext()

    /// A new page swiped away before it was added, or being written when iOS ended the app, offered
    /// again when quick add next opens empty.
    var quickAddDraft = QuickAddDraft()

    /// Quick add from the bar or the New Page key, landing where the reader is looking: in the pane
    /// on screen, which is the list whenever both are.
    func presentQuickAdd(from store: WorkspaceStore, in layout: ShellLayout) {
        isSwitcherPresented = false

        switch layout {
        case .single: presentQuickAdd(from: store, under: pane)
        case .sideBySide: presentQuickAdd(from: store, under: .list, besideCalendar: true)
        case .split: presentQuickAdd(from: store, under: .list, besideCalendar: path.isEmpty)
        }
    }

    func presentQuickAdd(from store: WorkspaceStore, under pane: Pane, besideCalendar: Bool = false) {
        quickAddPrefill = ""
        quickAddPrefillDate = nil
        quickAddPrefillMinutes = nil
        quickAddContext = QuickAddContext(
            scope: store.scope, day: pane == .week ? calendarDay : nil,
            calendarDay: besideCalendar ? calendarDay : nil)
        isQuickAddPresented = true
    }

    /// Search is put in place rather than pushed: its field sits at the bottom where the bar's button
    /// was, so the keyboard rising with it is the only motion. `replacing` is for the three panels,
    /// where it takes the detail column instead of stacking on the page there.
    func openSearch(replacing: Bool = false) {
        isSwitcherPresented = false
        guard !isSearchOnTop else { return }

        withTransaction(\.disablesAnimations, true) {
            let search = Destination.search(SearchDraft())
            if replacing { path = [search] } else { path.append(search) }
        }
    }

    /// Taken away as it was put in place, with no slide back.
    func closeSearch() {
        guard isSearchOnTop else { return }
        withTransaction(\.disablesAnimations, true) { _ = path.removeLast() }
    }

    private var isSearchOnTop: Bool {
        if case .search = path.last { return true }
        return false
    }

    /// The page a `?focus=1` link opened, whose timer starts when its editor appears.
    var focusPageId: String?

    struct FindRequest {
        let pageId: String
        let words: String
    }

    /// The words an opening page is to be scrolled to, which its screen takes.
    var findRequest: FindRequest?

    /// The blank page just made from the home screen, whose title takes the keyboard when its editor
    /// has loaded.
    var titleFocusPageId: String?

    /// A home-screen quick action waiting for the shell to act on it. The one that launched the app
    /// arrives before any view exists.
    var homeScreenAction: HomeScreenAction?

    /// A menu command or its key, waiting for the shell to act on it, since what some do depends on
    /// the shell's layout.
    var menuCommand: MenuCommand?

    /// Select mode hands the bottom of the screen to the list's verbs, so the shell's bar steps aside.
    var isSelectingPages = false
    var selectedPageIds: Set<String> = []

    func leaveSelection() {
        isSelectingPages = false
        selectedPageIds = []
    }

    /// The sheet or question a page's menu asked for, shown from the root so it stays up when the window
    /// changes shape.
    var pageActions = PageActionState()
    var pageActionsBinding: Binding<PageActionState> { Bindable(self).pageActions }

    /// Scrolling down shrinks the shell's bar to one button, and scrolling up or tapping it brings it back.
    var isBarMinimized = false

    var isSwitcherPresented = false
    var isSettingsPresented = false
    /// The page Settings opens on rather than its list. Cleared when the sheet closes.
    var settingsOpensOn: SettingsDestination?
    var isTrashPresented = false
    var isFolderManagerPresented = false

    /// The day the week pane should show next time it appears, when something outside it asked.
    var weekFocus: Date?

    /// The day the calendar is anchored on, and the span it shows from there. Held here rather
    /// than by the calendar, so a shell rebuilt around it, as when an iPhone Duo unfolds, opens on
    /// what it was showing.
    var calendarAnchor = Date()
    var calendarSpan: CalendarSpan?
    /// Whether the calendar's pane is wide enough to open on a week.
    var calendarFitsWeek = true
    /// The hour at the top of the calendar's grid when it was last scrolled, so paging to another
    /// day keeps the hours being read. Nil until then, and after Today, the bar's Calendar or the day
    /// turning, all of which open on the hour before now.
    var calendarTopHour: Int?

    /// The last moment the app looked at the clock, for the screens that name days against it. Held
    /// here so they redraw when the day turns: a row whose page hasn't changed isn't drawn again.
    private(set) var today = Date()
    /// The zone `today` was seen in.
    private var zone = TimeZone.current

    /// Catch up with the clock, taking the calendar along if it was left on the day that ended.
    func followDay(in layout: ShellLayout, calendar: Calendar) {
        let now = Date()
        let turn = DayTurn(from: today, in: zone, to: now, calendar: calendar)
        today = now
        zone = calendar.timeZone
        guard let turn else { return }

        let movesCalendar = turn.movesCalendar(on: calendarAnchor, showing: .shown(calendarSpan, in: layout, fitsWeek: calendarFitsWeek))
        guard movesCalendar else {
            calendarAnchor = turn.carried(calendarAnchor)
            return
        }

        calendarAnchor = now
        calendarTopHour = nil
    }

    /// The `YYYY-MM-DD` a page added from the calendar pane lands on.
    var calendarDay: String {
        WallClockDay.string(from: (calendarSpan ?? .day).addingDay(anchoredOn: calendarAnchor))
    }

    /// The page open on top of the workspace, if any.
    var openPageId: String? { path.last?.pageId }

    /// Quick add with the slot's time already chosen, so the sentence typed names the page, not the time.
    func presentQuickAdd(at date: Date, minutes: Int? = nil, from store: WorkspaceStore) {
        quickAddPrefill = ""
        quickAddPrefillDate = date
        quickAddPrefillMinutes = minutes
        quickAddContext = QuickAddContext(scope: store.scope, day: WallClockDay.string(from: date))
        isQuickAddPresented = true
    }

    /// Quick add from a link, with a day its words name already chosen rather than typed, so the
    /// widgets' "today" opens on today with an empty line. "today at 3pm" opens on that time, as a
    /// pressed calendar slot does.
    private func presentQuickAdd(linked words: String) {
        let parsed = ParsedLine(line: words, reference: Date())
        quickAddPrefill = words
        quickAddPrefillDate = nil
        quickAddPrefillMinutes = nil

        if let start = parsed.scheduledStart, let rest = parsed.removingWhen(from: words) {
            quickAddPrefill = rest
            if start.contains("T") {
                quickAddPrefillDate = StorageTimestamp.wallClock(start)
            } else {
                quickAddContext = QuickAddContext(day: start)
            }
        }
        isQuickAddPresented = true
    }

    /// Forget both prefills. Called when the sheet closes, whatever opened it.
    func clearQuickAddPrefill() {
        quickAddPrefill = ""
        quickAddPrefillDate = nil
        quickAddPrefillMinutes = nil
        quickAddContext = QuickAddContext()
    }

    /// One step back, as the open screen's own Back button.
    func goBack() {
        switch path.last {
        case .search: closeSearch()
        case .page: path.removeLast()
        case nil: break
        }
    }

    func open(page id: String, from source: PageSource? = nil, showing facts: PageFacts? = nil) {
        path.append(.page(id, from: source, showing: facts))
    }

    /// Open a page beside the list, in place of whatever the detail column holds. One already there keeps
    /// its place in the stack: what its row says may have changed since, and a changed place is a new screen.
    func openBeside(_ page: PageFacts) {
        let open = path.first.flatMap { $0.pageId == page.id ? $0 : nil }
        path = [open ?? .page(page.id, showing: page)]
    }

    /// A virtual occurrence opens its head page: editing one occurrence on its own would have to
    /// materialise a row first, which is a feature and not a side effect of tapping.
    func open(_ entry: CalendarEntry, from source: PageSource) {
        open(page: entry.pageId, from: source, showing: PageFacts(pageBehind: entry))
    }

    /// Open a page a search found by its body, at the words searched for.
    func open(page id: String, atWords words: String, from source: PageSource, showing facts: PageFacts) {
        findRequest = FindRequest(pageId: id, words: words)
        open(page: id, from: source, showing: facts)
    }

    func openReminderSettings() {
        settingsOpensOn = .reminders
        isSettingsPresented = true
    }

    func openCalendarAccountSettings() {
        settingsOpensOn = .calendarAccounts
        isSettingsPresented = true
    }

    var isSheetPresented: Bool {
        isSettingsPresented || isTrashPresented || isFolderManagerPresented || isQuickAddPresented
            || pageActions.sheet != nil
    }

    /// Take down the root's sheets, which would cover a page or search opened beneath them.
    func closeSheets() {
        isSettingsPresented = false
        isTrashPresented = false
        isFolderManagerPresented = false
        isQuickAddPresented = false
        pageActions = PageActionState()
    }

    /// Open a page just made, ready for its title. Put in place rather than pushed, since the title
    /// can't take the keyboard until a push has finished sliding.
    func openBlank(page id: String) {
        isSwitcherPresented = false
        titleFocusPageId = id
        withTransaction(\.disablesAnimations, true) { path = [.page(id)] }
    }

    func showWeek(on day: Date) {
        weekFocus = day
        isSwitcherPresented = false
        pane = .week
    }

    /// A page just added, ringed on the calendar for a moment so the eye finds where it landed.
    struct MarkedBlock: Equatable {
        let id = UUID()
        /// Matched against a block's key, which is the page id only for the page's own block, so a
        /// repeating page is marked on its first date and not on the dates projected from it.
        let pageId: String
        /// The hour the block starts, which the grid scrolls to. Nil for an all-day page.
        let hour: Int?

        init(_ page: Page) {
            pageId = page.id
            hour = page.scheduledStart.flatMap(CalendarGeometry.minutesIntoDay).map { $0 / 60 }
        }
    }

    var markedBlock: MarkedBlock?

    /// Whether the calendar is on screen with `day`'s blocks in it. Month shows no blocks to mark.
    func showsCalendar(on day: String, in layout: ShellLayout, calendar: Calendar) -> Bool {
        let isOnScreen =
            switch layout {
            case .single: pane == .week && path.isEmpty
            case .sideBySide: true
            case .split: path.isEmpty
            }
        let span = CalendarSpan.shown(calendarSpan, in: layout, fitsWeek: calendarFitsWeek)
        guard isOnScreen, span != .month else { return false }

        return span.days(anchoredOn: calendarAnchor, calendar: calendar).map(WallClockDay.string(from:)).contains(day)
    }

    /// Open the calendar on the day `page` landed on, with its block marked.
    func showOnCalendar(_ page: Page, in layout: ShellLayout) {
        guard let start = page.scheduledStart, let day = DayLabel.date(from: String(start.prefix(10))) else { return }

        if CalendarSpan.shown(calendarSpan, in: layout, fitsWeek: calendarFitsWeek) == .month { calendarSpan = .day }
        path = []
        showWeek(on: day)
        markedBlock = MarkedBlock(page)
    }

    /// Show today's pages. Also the landing point for the "Open today" intent,
    /// which has no view to route through and moves this state directly.
    func showToday(store: WorkspaceStore? = nil) {
        wasSentSomewhere = true
        pane = .list
        path = []
        store?.scope = .today
        pendingView = .today
    }

    /// A link or intent has chosen where the app is, so a launch doesn't put the reader back where
    /// they left off. Its own flag because Today, which one can ask for, is also where a launch starts.
    private(set) var wasSentSomewhere = false

    /// A view an entry point asked for before the store was ready, as an intent or link can
    /// during launch. Recorded and applied once the store exists, rather than dropped.
    var pendingView: LeftOff.View?

    /// Apply anything an entry point asked for before the store was ready.
    func applyPending(to store: WorkspaceStore) {
        guard let pendingView else { return }

        // A folder is found among the store's, which arrive with its first read.
        if case .folder = pendingView, store.isLoading { return }

        self.pendingView = nil

        guard let scope = store.scope(for: pendingView) else {
            store.notice = WorkspaceStore.Notice(String(localized: "That folder no longer exists."))
            return
        }

        store.scope = scope
    }

    private func show(_ view: LeftOff.View, in store: WorkspaceStore) {
        wasSentSomewhere = true
        pane = .list
        path = []
        pendingView = view
        applyPending(to: store)
    }

    /// Act on a deep link. An unrecognised one is logged, not shown: it arrives from outside (a stale
    /// notification, a typed link) and there is nothing useful to tell the user.
    func handle(_ url: URL, store: WorkspaceStore) {
        guard let link = parseDeepLink(url: url.absoluteString) else {
            Self.log.notice(
                "ignored a link Pikos can't read: \(LinkText.shape(url), privacy: .public), query \(url.query() ?? "none", privacy: .private)"
            )
            return
        }

        isSwitcherPresented = false

        // A link that navigates empties the stack; one that presents leaves the open page alone.
        switch link {
        case .view(let viewId):
            // Exhaustive, so a new view id can't be silently ignored.
            let view: LeftOff.View =
                switch viewId {
                case .today: .today
                case .upcoming: .upcoming
                case .inbox: .inbox
                }
            show(view, in: store)

        case .folder(let folderId):
            show(.folder(id: folderId), in: store)

        case .page(let pageId, let focus):
            wasSentSomewhere = true
            // A jump, not a step: appending would build a back stack nobody walked.
            path = [.page(pageId)]
            focusPageId = focus ? pageId : nil

        case .calendar:
            wasSentSomewhere = true
            path = []
            showWeek(on: Date())

        case .quickAdd(let prefill):
            presentQuickAdd(linked: prefill)

        case .search(let prefill):
            wasSentSomewhere = true
            path = [.search(SearchDraft(query: prefill))]
        }
    }
}
