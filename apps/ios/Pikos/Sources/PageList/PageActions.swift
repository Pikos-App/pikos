import PikosCore
import PikosSupport
import SwiftUI

/// What a page action needs to know, whichever record the page arrived as.
///
/// A listed page is a `PageSummary` and an open one a `Page`. Neither is a type this repo
/// declares, so a conformance to share their facts could collide with the next binding
/// regeneration. One value type built from either lets the editor offer the list's menu.
struct PageFacts: Identifiable, Hashable {
    let id: String
    let title: String
    let subtitle: String?
    let folderId: String?
    let priority: Int64
    let tags: [String]
    let status: String
    let scheduledStart: String?
    let scheduledEnd: String?
    let isRecurring: Bool
    let scheduleLocked: Bool
    /// The rule's date this page stands for, which a repeating page's move or delete of one
    /// date is keyed by: the head's own day, or a projected block's original date.
    let occurrenceDate: String?
    /// Made from a block on a calendar, so its dates are the block's.
    let isCalendarBlock: Bool
    /// A date of a series that can't be finished until the open day before it is.
    let waitsForEarlierDay: Bool

    init(_ page: PageSummary) {
        id = page.id
        title = page.title
        subtitle = page.subtitle
        folderId = page.folderId
        priority = page.priority
        tags = page.tags
        status = page.status
        scheduledStart = page.scheduledStart
        scheduledEnd = page.scheduledEnd
        isRecurring = page.isRecurring
        scheduleLocked = page.scheduleLocked
        occurrenceDate = page.scheduledStart.map { String($0.prefix(10)) }
        isCalendarBlock = false
        waitsForEarlierDay = false
    }

    init(_ page: Page) {
        id = page.id
        title = page.title
        subtitle = page.subtitle
        folderId = page.folderId
        priority = page.priority
        tags = page.tags
        status = page.status
        scheduledStart = page.scheduledStart
        scheduledEnd = page.scheduledEnd
        isRecurring = page.isRecurring
        scheduleLocked = page.scheduleLocked
        occurrenceDate = page.scheduledStart.map { String($0.prefix(10)) }
        isCalendarBlock = false
        waitsForEarlierDay = false
    }

    /// From a calendar block. The dates are the block's own, so a projected occurrence's rather
    /// than the head's: a move or delete from the block is of that one date.
    @MainActor
    init(_ entry: CalendarEntry) {
        id = entry.pageId
        title = entry.title
        subtitle = entry.subtitle
        folderId = entry.folderId
        priority = entry.priority
        tags = entry.tags
        status = entry.status
        scheduledStart = entry.scheduledStart
        scheduledEnd = entry.scheduledEnd
        isRecurring = entry.isRecurring
        scheduleLocked = entry.scheduleLocked
        occurrenceDate = entry.originalDate ?? String(entry.scheduledStart.prefix(10))
        isCalendarBlock = true
        waitsForEarlierDay = entry.isRecurring && !entry.pageStatus.isClosed && !entry.canCompleteOccurrence
    }

    /// The page a calendar block opens, with the page's own dates rather than the block's.
    init(pageBehind entry: CalendarEntry) {
        id = entry.pageId
        title = entry.title
        subtitle = entry.subtitle
        folderId = entry.folderId
        priority = entry.priority
        tags = entry.tags
        status = entry.status
        scheduledStart = entry.pageScheduledStart
        scheduledEnd = entry.pageScheduledEnd
        isRecurring = entry.isRecurring
        scheduleLocked = entry.scheduleLocked
        occurrenceDate = entry.pageScheduledStart.map { String($0.prefix(10)) }
        isCalendarBlock = false
        waitsForEarlierDay = false
    }

    init(_ hit: SearchHit) {
        id = hit.pageId
        title = hit.title
        subtitle = hit.subtitle
        folderId = hit.folderId
        priority = hit.priority
        tags = hit.tags
        status = hit.status
        scheduledStart = hit.scheduledStart
        scheduledEnd = hit.scheduledEnd
        isRecurring = hit.isRecurring
        scheduleLocked = hit.scheduleLocked
        occurrenceDate = hit.scheduledStart.map { String($0.prefix(10)) }
        isCalendarBlock = false
        waitsForEarlierDay = false
    }

    var pageStatus: PageStatus { PageStatus(stored: status) }

    /// Only an open page. A connected calendar's series is skipped a date at a time, from its block.
    var canSkip: Bool { !pageStatus.isClosed && (!isRecurring || actsOnOneDate) }

    /// A repeating page is sent to a day one date at a time; a calendar's page belongs to the
    /// calendar.
    var canSendToDay: Bool { !scheduleLocked }

    /// Whether its verbs are about the one date it names. A connected calendar's series has that only
    /// as a block: anywhere else it carries the day the series began.
    var actsOnOneDate: Bool { isRecurring && (!scheduleLocked || isCalendarBlock) }

    /// One date of a connected calendar's series. The calendar keeps the date, so only Pikos drops
    /// it, and Delete, which would take every date without asking, isn't offered beside that.
    var isCalendarsDate: Bool { isRecurring && scheduleLocked && isCalendarBlock }

    func offers(_ action: PageActionRules.Action) -> Bool {
        PageActionRules.offers(
            action, isRecurring: isRecurring, scheduleLocked: scheduleLocked,
            hasDate: !(scheduledStart ?? "").isEmpty)
    }
}

/// What a page menu has asked the screen to show.
///
/// Held by `Route` and handed to the menu as a binding: a `.sheet` wants a view that stays put, and
/// neither a menu nor a screen in an iPad's window is one.
struct PageActionState {
    enum Sheet: Identifiable {
        case schedule(PageFacts)
        /// Select mode's pages.
        case schedulePages([PageSummary])
        /// Only for a page with a date, which is the day the time is set on.
        case time(PageFacts)
        case tags(PageFacts)
        case repeatRule(PageFacts)
        case folder(PageFacts)

        var id: String {
            switch self {
            case .schedule(let page): return "schedule-\(page.id)"
            case .schedulePages: return "schedule-pages"
            case .time(let page): return "time-\(page.id)"
            case .tags(let page): return "tags-\(page.id)"
            case .repeatRule(let page): return "repeat-\(page.id)"
            case .folder(let page): return "folder-\(page.id)"
            }
        }
    }

    var sheet: Sheet?
    var renaming: PageFacts?
    var renameText = ""
    /// A repeating page whose Delete was chosen, asked "this date or all of them" first.
    var deletingSeries: SeriesDeletion?

    struct SeriesDeletion {
        let page: PageFacts
        let afterDelete: () -> Void
    }

    /// A date whose Complete or Skip was chosen with earlier days still open.
    var closing: OccurrenceActions.ScopeQuestion?

    var isAskingWhatToClose: Bool {
        get { closing != nil }
        set { if !newValue { closing = nil } }
    }

    /// A page written out and waiting for the share sheet.
    var sharing: SharedPage?

    /// What the shared page's file is missing, said once the share sheet has gone.
    var shareShortfall: String?

    struct SharedPage: Identifiable {
        let url: URL
        var id: URL { url }
    }

    var isAskingAboutSeries: Bool {
        get { deletingSeries != nil }
        set { if !newValue { deletingSeries = nil } }
    }

    init() {}

    /// Delete from the hold menu, a row's swipe and a calendar block. A series goes with every
    /// date it has left, so it asks first. A calendar's series doesn't: its dates are upstream's,
    /// and there is no one date to delete here.
    @MainActor
    mutating func delete(_ page: PageFacts, in store: WorkspaceStore, afterDelete: @escaping () -> Void = {}) {
        let asksAboutSeries = page.isRecurring && !page.scheduleLocked
        if asksAboutSeries {
            deletingSeries = SeriesDeletion(page: page, afterDelete: afterDelete)
            return
        }

        Task {
            await store.trash(pageId: page.id, title: page.title)
            afterDelete()
        }
    }

    /// Bound to the presence of a page, so the flag and the page cannot disagree.
    var isRenaming: Bool {
        get { renaming != nil }
        set { if !newValue { renaming = nil } }
    }
}

/// The long press menu: the desktop's right-click menu, with the likeliest changes first.
///
/// The same menu in the list, search, the calendar, Up next and the editor, so a page offers the
/// same verbs wherever it is held. The top row finishes the page or sends it to today or tomorrow.
/// On a repeating page a header names the date they act on. `PageVerbs` is the same list for
/// VoiceOver.
///
/// What a calendar owns is withheld from its pages: a mirror's title, dates and placement
/// belong upstream and the workspace refuses all three. Tags, priority and Delete stay; a
/// mirror can be removed locally, and that path keeps the tombstone.
struct PageActionsMenu: View {
    let page: PageFacts
    @Binding var state: PageActionState
    /// Off in the editor, where the title is edited in place.
    var showsRename = true
    /// The page's reminders, which only the editor has loaded; a menu without them offers no Reminder.
    var reminders: Binding<PageReminders>?
    /// Runs after the page has been moved to the trash, so an editor showing the page can leave.
    var afterDelete: () -> Void = {}

    @Environment(WorkspaceStore.self) private var store
    @Environment(ExportStore.self) private var exports
    @Environment(Route.self) private var route

    var body: some View {
        // Not a `Section`'s title, which a menu drops when a `ControlGroup` is all the section has.
        if let dateHeader { Text(dateHeader) }

        topItems

        dateItems
        priorityPicker
        filingItems
        reminderMenu

        Divider()

        pageItems
    }

    /// The day itself, never Today or Tomorrow, which are the names of two buttons under it.
    private var dateHeader: String? {
        guard page.actsOnOneDate, !page.pageStatus.isClosed, let start = page.scheduledStart else { return nil }

        let day = DayLabel.short(String(start.prefix(10)))

        return page.waitsForEarlierDay
            ? String(localized: "\(day)\nComplete waits for its earlier open day.") : day
    }

    @ViewBuilder
    private var topItems: some View {
        if page.isCalendarBlock {
            Button {
                route.open(page: page.id)
            } label: {
                Label("Open", systemImage: "doc.text")
            }
        }

        ControlGroup {
            // Shown and disabled rather than missing: a verb that silently vanishes reads as a bug.
            Button {
                Task { await OccurrenceActions.toggleDone(page, asking: $state, in: store) }
            } label: {
                Label(
                    page.pageStatus.isClosed ? "Reopen" : "Complete",
                    systemImage: page.pageStatus.isClosed ? TaskSymbol.open : TaskSymbol.done)
            }
            .disabled(page.waitsForEarlierDay)
            if page.canSendToDay {
                ForEach([WhenChoice.today, .tomorrow]) { choice in
                    Button {
                        Task { await store.send(page, to: choice) }
                    } label: {
                        Label(choice.label, systemImage: choice.systemImage)
                    }
                }
            }
        }

        if page.canSkip {
            Button {
                Task { await OccurrenceActions.skip(page, asking: $state, in: store) }
            } label: {
                Label("Skip", systemImage: TaskSymbol.skipped)
            }
        }
    }

    @ViewBuilder
    private var dateItems: some View {
        if !page.scheduleLocked {
            Menu {
                PageWhenItems(page: page, choices: [.thisWeekend, .nextWeek], state: $state)
            } label: {
                Label("When", systemImage: "calendar")
            }

            Button {
                state.sheet = .repeatRule(page)
            } label: {
                Label("Repeat…", systemImage: "repeat")
                Text(store.repeatLabel(of: page)?.full ?? String(localized: "Never"))
            }
        }
    }

    // A submenu rather than a palette, which stops a draggable row lifting.
    private var priorityPicker: some View {
        Picker(
            selection: Binding(
                get: { PagePriority(stored: page.priority)?.stored ?? 0 },
                set: { stored in
                    Task { await store.changePriority(of: [page], to: PagePriority(stored: stored)) }
                })
        ) {
            PriorityChoices()
        } label: {
            Label("Priority", systemImage: "flag")
        }
        .pickerStyle(.menu)
    }

    @ViewBuilder
    private var filingItems: some View {
        if page.offers(.moveToFolder) {
            Picker(
                selection: Binding(get: { page.folderId }, set: { move(to: $0) })
            ) {
                FolderChoices(folders: store.fileableFolders)
            } label: {
                Label("Move to folder", systemImage: "folder")
            }
            .pickerStyle(.menu)
        }

        Button {
            state.sheet = .tags(page)
        } label: {
            Label("Tags…", systemImage: "tag")
        }
    }

    @ViewBuilder
    private var reminderMenu: some View {
        if let reminders, let start = page.scheduledStart {
            Menu {
                ReminderMenuItems(
                    pageId: page.id, isAllDay: CalendarGeometry.isAllDay(start), reminders: reminders)
            } label: {
                Label("Reminder", systemImage: "bell")
            }
        }
    }

    @ViewBuilder
    private var pageItems: some View {
        if showsRename && page.offers(.rename) {
            Button {
                state.renameText = page.title
                state.renaming = page
            } label: {
                Label("Rename", systemImage: "pencil")
            }
        }

        Button {
            Task { await exports.share(page, from: $state, reportingTo: store) }
        } label: {
            Label("Share…", systemImage: "square.and.arrow.up")
        }

        if page.isCalendarsDate {
            Button {
                Task { await store.deleteDate(of: page) }
            } label: {
                Label("Remove this date from Pikos", systemImage: "calendar.badge.minus")
            }
        } else {
            Button(role: .destructive) {
                state.delete(page, in: store, afterDelete: afterDelete)
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }

    private func move(to folderId: String?) {
        Task { await store.file(page, toFolder: folderId) }
    }
}

extension ExportStore {
    /// Write a page out and hand it to the screen's share sheet.
    func share(_ page: PageFacts, from state: Binding<PageActionState>, reportingTo store: WorkspaceStore) async {
        do {
            guard let file = try await pageFile(id: page.id) else { return }

            state.wrappedValue.shareShortfall = file.shortfall
            state.wrappedValue.sharing = PageActionState.SharedPage(url: file.url)
        } catch {
            store.failure = FailureNotice(doing: "share the page", error: error)
        }
    }
}

/// Where a page can be sent: the hold menu's When and a list row's date, so both offer the same days.
struct PageWhenItems: View {
    let page: PageFacts
    let choices: [WhenChoice]
    @Binding var state: PageActionState

    @Environment(WorkspaceStore.self) private var store

    var body: some View {
        let clear: (() -> Void)? = page.offers(.clearDate) ? { Task { await store.clearDate(page) } } : nil
        let clearNote = page.isRecurring ? String(localized: "Also stops the repeat") : nil
        let pickTime: (() -> Void)? = page.scheduledStart != nil ? { state.sheet = .time(page) } : nil

        if page.canSendToDay {
            WhenMenuItems(
                choices: choices,
                onChoose: { choice in Task { await store.send(page, to: choice) } },
                onPickDate: { state.sheet = .schedule(page) },
                onPickTime: pickTime,
                onClear: clear, clearNote: clearNote)
        } else {
            WhenMenuItems(
                choices: [], onChoose: { _ in }, onPickDate: { state.sheet = .schedule(page) },
                onClear: clear, clearNote: clearNote)
        }
    }
}

/// The four priorities, paired with the numbers they are stored as and the colour each one
/// shows in.
///
/// Low number first, 1 urgent through 4 low, the opposite way to the names. Written out rather
/// than derived so the menu's order, the column's meaning and the row's colour cannot drift.
enum PagePriority: Int64, CaseIterable, Identifiable {
    case urgent = 1
    case high = 2
    case medium = 3
    case low = 4

    var id: Int64 { rawValue }
    var stored: Int64 { rawValue }

    var value: Priority {
        switch self {
        case .urgent: return .urgent
        case .high: return .high
        case .medium: return .medium
        case .low: return .low
        }
    }

    var name: String {
        switch self {
        case .urgent: return String(localized: "Urgent")
        case .high: return String(localized: "High")
        case .medium: return String(localized: "Medium")
        case .low: return String(localized: "Low")
        }
    }

    /// The desktop's marks. Shape tells the levels apart where colour alone does not: on the dark
    /// theme High's amber and Medium's yellow read as one.
    var mark: String {
        switch self {
        case .urgent: return "!!"
        case .high: return "!"
        case .medium: return "··"
        case .low: return "·"
        }
    }

    var color: Color {
        switch self {
        case .urgent: return .priorityUrgent
        case .high: return .statusDueSoon
        case .medium: return Color(PikosToken.yellow500)
        case .low: return .statusOpen
        }
    }

    var textColor: Color { Color(PikosToken.priorityText(value)) }

    /// The priority a stored number names, or nil for none and anything out of range, which is
    /// shown as nothing rather than as the nearest colour.
    init?(stored: Int64) {
        self.init(rawValue: stored)
    }
}

extension View {
    /// Attach the sheets and the rename alert a `PageActionsMenu` can ask for, once, at the root.
    func pageActionSheets(_ state: Binding<PageActionState>) -> some View {
        modifier(PageActionSheets(state: state))
    }
}

/// Where to file a page, chosen in one tap: the sheet closes on the choice. The search field
/// also names a new folder, as the desktop's "Search or create…" does.
private struct FolderPickerSheet: View {
    let page: PageFacts

    @Environment(WorkspaceStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var query = ""

    var body: some View {
        NavigationStack {
            List {
                Group {
                    if let newName {
                        Button {
                            create(named: newName)
                        } label: {
                            Label("Create “\(newName)”", systemImage: "folder.badge.plus")
                        }
                    }
                    Picker("Folder", selection: choice) {
                        if trimmedQuery.isEmpty {
                            FolderChoices(folders: store.fileableFolders)
                        } else {
                            FolderChoices(
                                folders: matches, showsInbox: Self.inbox.localizedStandardContains(trimmedQuery))
                        }
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                }
                .pikosFormRows()
            }
            .pikosFormStyle()
            .searchable(
                text: $query, placement: .navigationBarDrawer(displayMode: .always),
                prompt: "Search or create…")
            .navigationTitle("Move to folder")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .keyboardShortcut(.cancelAction)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private static let inbox = String(localized: "Inbox")

    private var trimmedQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var matches: [Folder] {
        store.fileableFolders.filter { $0.name.localizedStandardContains(trimmedQuery) }
    }

    /// What the search would make, unless a folder already has that name.
    private var newName: String? {
        let name = trimmedQuery
        let names = [Self.inbox] + store.fileableFolders.map(\.name)
        let isTaken = names.contains { $0.localizedCaseInsensitiveCompare(name) == .orderedSame }
        return name.isEmpty || isTaken ? nil : name
    }

    private var choice: Binding<String?> {
        Binding(
            get: { page.folderId },
            set: { folderId in
                dismiss()
                Task { await store.file(page, toFolder: folderId) }
            })
    }

    private func create(named name: String) {
        dismiss()
        Task {
            guard let folder = await store.createFolder(named: name) else { return }

            await store.file(page, toFolder: folder.id)
        }
    }
}

private struct PageActionSheets: ViewModifier {
    @Binding var state: PageActionState
    @Environment(WorkspaceStore.self) private var store
    @Environment(ExportStore.self) private var exports
    @Environment(Route.self) private var route

    func body(content: Content) -> some View {
        content
            .sheet(item: $state.sheet) { sheet in
                Group {
                    switch sheet {
                    case .schedule(let page): SchedulePageSheet(page: page)
                    case .schedulePages(let pages): SchedulePageSheet(pages: pages) { route.leaveSelection() }
                    case .time(let page):
                        PageTimeSheet(page: page) { chosen in
                            Task {
                                await store.move(page, to: chosen.start, end: chosen.end)
                            }
                        }
                    case .tags(let page): TagsSheet(page: page)
                    case .repeatRule(let page): RepeatSheet(page: page)
                    case .folder(let page): FolderPickerSheet(page: page)
                    }
                }
                .failureAlert(isHeld: state.sheet == nil)
            }
            .sheet(item: $state.sharing, onDismiss: finishSharing) { shared in
                ShareSheet(url: shared.url) { state.sharing = nil }
            }
            .confirmationDialog(
                deletionTitle, isPresented: $state.isAskingAboutSeries, titleVisibility: .visible,
                presenting: state.deletingSeries
            ) { deletion in
                Button("Delete this date", role: .destructive) {
                    Task { await store.deleteDate(of: deletion.page) }
                }
                Button("Delete all dates", role: .destructive) {
                    Task {
                        await store.trash(pageId: deletion.page.id, title: deletion.page.title)
                        deletion.afterDelete()
                    }
                }
                Button("Cancel", role: .cancel) {}
            } message: { _ in
                Text("It repeats. Delete just this date, or every date it has left.")
            }
            .confirmationDialog(
                state.closing?.title ?? "", isPresented: $state.isAskingWhatToClose,
                titleVisibility: .visible, presenting: state.closing
            ) { question in
                Button("This date") {
                    Task { await OccurrenceActions.resolve(question, scope: .one, in: store) }
                }
                Button(question.allLabel) {
                    Task { await OccurrenceActions.resolve(question, scope: .all, in: store) }
                }
                Button("Cancel", role: .cancel) {}
            } message: { question in
                Text(question.message)
            }
            // An alert rather than an inline edit: an editable row competes with the tap that
            // opens the page, and a phone has no hover to disambiguate.
            .alert("Rename page", isPresented: $state.isRenaming) {
                TextField("Title", text: $state.renameText)
                Button("Cancel", role: .cancel) { state.renaming = nil }
                Button("Rename") { commitRename() }
                    .keyboardShortcut(.defaultAction)
            }
    }

    private func finishSharing() {
        exports.removeSharedPage()
        guard let shortfall = state.shareShortfall else { return }

        state.shareShortfall = nil
        store.failure = FailureNotice(title: String(localized: "Some of this page was left out"), message: shortfall)
    }

    private var deletionTitle: String {
        let title = state.deletingSeries.map { $0.page.title.isEmpty ? String(localized: "Untitled") : $0.page.title }
        return String(localized: "Delete “\(title ?? "")”?")
    }

    private func commitRename() {
        guard let page = state.renaming else { return }
        state.renaming = nil
        let title = state.renameText
        Task { await store.renamePage(id: page.id, to: title) }
    }
}
