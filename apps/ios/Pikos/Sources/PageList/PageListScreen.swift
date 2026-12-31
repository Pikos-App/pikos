import PikosCore
import PikosSupport
import SwiftUI
import TipKit

/// The list pane: the view being shown, the hours that rise under it while a page is lifted, and every
/// verb a row has. The hours are left out wherever the calendar is on screen beside it.
struct PageListScreen: View {
    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(SettingsStore.self) private var settings
    @Environment(PageDragSession.self) private var drag
    @Environment(DeviceSync.self) private var deviceSync
    @Environment(CalendarSyncStore.self) private var calendars

    @State private var isMovingOverdue = false
    @State private var isSwipeTipAvailable = false
    @State private var titleScroll = PaneTitleScroll()
    @State private var paneHeight: CGFloat = 0

    private let swipeTip = SwipeRowTip()

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.shellLayout) private var layout
    @Environment(\.isSidebarShown) private var isSidebarShown

    private var isSelecting: Bool { route.isSelectingPages }
    private var selection: Set<String> { route.selectedPageIds }

    var body: some View {
        VStack(spacing: 0) {
            content
                .frame(maxHeight: .infinity)
                .overlay(alignment: .top) {
                    if showsLargeTitle && !isSidebarShown {
                        LargeTitleSpring(scroll: titleScroll, onHold: openFolders)
                    }
                }
            if isSelecting || layout != .single {
                Color.clear.frame(height: ShellBar.clearance)
            } else {
                DayPeek()
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            VStack(spacing: 0) {
                header
                NotSyncingBannerView()
                    // Its reason scrolls past this, so at large text it can't take the list's whole room.
                    .frame(maxHeight: paneHeight / 2)
                    .fixedSize(horizontal: false, vertical: true)
                    .background(.surfacePrimary)
            }
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { titleScroll.barBottom = $0 }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { paneHeight = $0 }
        .background(.surfacePrimary)
        .overlay(alignment: .bottom) {
            if isSelecting {
                selectionBar
                    .transition(.opacity)
            }
        }
        .environment(\.editMode, .constant(isSelecting ? .active : .inactive))
        .animation(reduceMotion ? nil : .pkQuick, value: isSelecting)
        .onChange(of: store.scope) { _, _ in route.leaveSelection() }
        .onChange(of: isInboxHolding, initial: true) { _, isHolding in
            if isHolding { settings.inboxHasHeld = true }
        }
        .task {
            for await status in swipeTip.statusUpdates {
                isSwipeTipAvailable = status == .available
                if case .invalidated = status { SwitchViewTip.isSwipeTipDone = true }
            }
        }
    }

    // MARK: - Header

    @ViewBuilder
    private var header: some View {
        if isSelecting {
            PaneHeader {
                HeaderTextButton(
                    title: selection.count == selectable.count && store.nextWindow == nil ? "Deselect all" : "Select all"
                ) {
                    if selection.count == selectable.count && store.nextWindow == nil {
                        route.selectedPageIds = []
                    } else {
                        Task {
                            guard await store.loadAllRows() else {
                                store.errorMessage = String(localized: "Couldn’t read the whole list, so nothing was selected.")
                                return
                            }
                            route.selectedPageIds = Set(selectable.map(\.id))
                        }
                    }
                }
            } trailing: {
                Text(selection.isEmpty ? String(localized: "Select pages") : String(localized: "\(selection.count) selected"))
                    .font(.pkUI)
                    .foregroundStyle(.textSecondary)
                HeaderTextButton(title: "Done", weight: .semibold) { route.leaveSelection() }
            }
        } else {
            PaneHeader {
                if !isSidebarShown { switcherButton }
                if showsLargeTitle {
                    SmallTitleSlot(scroll: titleScroll, onHold: isSidebarShown ? nil : { openFolders() }) {
                        smallTitle(subline(day: nil))
                    }
                } else {
                    smallTitle(subline(day: Self.shortDay))
                }
            } trailing: {
                if !store.scope.isDateGrouped {
                    sortMenu
                }
                let select = HeaderTextButton(title: "Select", action: enterSelection)
                if canSelect {
                    select
                } else {
                    // Its room is kept, so the tools beside it stay put when the first page arrives.
                    select.hidden()
                }
            }
        }
    }

    /// A phone on its side has too little height for one, so its bar always holds the name, as the system's does.
    private var showsLargeTitle: Bool { layout != .sideBySide }

    private func openFolders() { route.isSwitcherPresented = true }

    private var switcherButton: some View {
        Button(action: openFolders) {
            Image(systemName: "line.3.horizontal")
                .symbolSize(18, weight: .medium, beside: .body)
                .foregroundStyle(.textSecondary)
                .headerGlass()
        }
        .buttonStyle(HeaderButtonStyle())
        .springLoadingBehavior(.enabled)
        .accessibilityLabel("Switch view")
        .accessibilityInputLabels([String(localized: "Switch view"), String(localized: "Menu"), store.scope.title])
        .accessibilityValue(store.scope.title)
        .popoverTip(SwitchViewTip(), arrowEdge: .top)
    }

    private var largeTitle: some View {
        opensFolders {
            VStack(alignment: .leading, spacing: 2) {
                Text(store.scope.title)
                    .font(.pkLargeTitle)
                    .foregroundStyle(.textPrimary)
                    .lineLimit(2)
                    .minimumScaleFactor(0.6)
                    .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: {
                        titleScroll.titleBottom = $0
                    }
                ViewThatFits(in: .horizontal) {
                    Text(subline(day: .gregorianDay.weekday(.wide).month(.wide).day()))
                        .lineLimit(1)
                    Text(subline(day: Self.shortDay))
                }
                .font(.pkUI)
                .foregroundStyle(.textTertiary)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityIdentifier("Large title")
    }

    private func smallTitle(_ subline: String) -> some View {
        opensFolders {
            VStack(alignment: .leading, spacing: 0) {
                Text(store.scope.title)
                    .font(.system(.headline))
                    .foregroundStyle(.textPrimary)
                Text(subline)
                    .font(.pkUISm)
                    .foregroundStyle(.textTertiary)
            }
            .lineLimit(1)
            .padding(.leading, 6)
            .frame(minHeight: 44)
        }
        .accessibilityIdentifier("Small title")
    }

    /// Spring-loaded, so a page carried onto the name and held there opens the folders to drop it on. Read out
    /// as a heading, since Switch view beside it is the same button.
    @ViewBuilder
    private func opensFolders(@ViewBuilder _ title: () -> some View) -> some View {
        if isSidebarShown {
            title().accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
        } else {
            Button(action: openFolders) {
                title().contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .springLoadingBehavior(.enabled)
            .allowsHitTesting(!isSelecting)
            .accessibilityRemoveTraits(.isButton)
            .accessibilityAddTraits(.isHeader)
        }
    }

    private static let shortDay = Date.FormatStyle.gregorianDay.weekday(.abbreviated).month(.abbreviated).day()

    /// `day` is nil where there's no room to say which days these are.
    private func subline(day: Date.FormatStyle?) -> String {
        let count = store.openCount.map { open in
            open == 0 ? String(localized: "Nothing open") : String(localized: "\(open) open")
        }
        let note = deviceSync.syncingNote
        let syncing = note.isShown ? note.progress.text : nil
        let place: String? = day.flatMap { day in
            switch store.scope {
            case .today: route.today.formatted(day)
            case .upcoming: String(localized: "Next seven days")
            case .inbox, .folder: nil
            }
        }
        let parts = [place, count, syncing].compactMap { $0 }

        // A space holds the line's height until there's a count, so the list under it doesn't move.
        return parts.isEmpty ? " " : parts.joined(separator: " · ")
    }

    /// Today and Upcoming leave it out: they are ordered by time, which is what makes them those views.
    private var sortMenu: some View {
        Menu {
            Picker("Sort by", selection: sortBinding) {
                ForEach(PageSort.Mode.allCases, id: \.self) { mode in
                    Text(mode.label).tag(mode)
                }
            }
            #if DEBUG
                if let read = store.lastRefresh {
                    Divider()
                    Text("Last read in \(Int(read / .milliseconds(1))) ms")
                }
                if let count = store.readCount {
                    Text("Reads so far: \(count.calls) calls, \(count.rows) rows")
                }
            #endif
        } label: {
            Image(systemName: "arrow.up.arrow.down")
                .symbolSize(16, weight: .medium, beside: .body)
                .foregroundStyle(.textSecondary)
                .headerGlass()
        }
        .accessibilityLabel("Sort")
    }

    // MARK: - Content

    @ViewBuilder
    private var content: some View {
        let isWaiting = store.isLoading || (store.listState == .reading && store.pages.isEmpty)
        if isWaiting {
            underLargeTitle {
                ProgressView()
                    .appearsLate()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        } else if store.listState == .failed {
            underLargeTitle {
                UnreadState(String(localized: "Couldn’t load this list")) { await store.refresh() }
            }
        } else if store.pages.isEmpty && store.completedTotal == 0 {
            // Nothing open *and* nothing finished; a view of finished work still has a section to reach.
            underLargeTitle { emptyState }
        } else {
            // The next page due today, and the page on now, move on as their times pass.
            TimelineView(.everyMinute) { context in
                list(now: context.date)
            }
        }
    }

    private func underLargeTitle(@ViewBuilder _ state: () -> some View) -> some View {
        VStack(spacing: 0) {
            if showsLargeTitle { largeTitle }
            state()
        }
    }

    private func list(now: Date) -> some View {
        let clock = WallClockDay.instant(from: now)
        let nextDueId = RowDateTone.nextDueTodayId(in: store.pages, now: clock)

        // No selection binding: select mode's circle is the row's own, so edit mode only adds handles.
        return List {
            if showsLargeTitle {
                largeTitle
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.surfacePrimary)
                    .listRowSeparator(.hidden)
            }

            // Only while the tip is live: an invalidated TipView still leaves an empty row behind.
            if !isSelecting && isSwipeTipAvailable {
                TipView(swipeTip)
                    .tipBackground(.surfaceSecondary)
                    .listRowBackground(Color.surfacePrimary)
                    .listRowSeparator(.hidden)
            }

            if visibleSections.isEmpty {
                nothingOpen
                    .padding(.vertical, 48)
                    .listRowBackground(Color.surfacePrimary)
                    .listRowSeparator(.hidden)
            }

            // Headings are rows, not sticky `Section` headers: the desktop's don't stick, and a plain
            // List's header carries top padding nothing can remove.
            openRows(nextDueId: nextDueId, now: clock)

            completedSection

            if isStarterFolder && !hasConnectedCalendar {
                connectCalendarOffer
            }
        }
        .listStyle(.plain)
        .minimizesShellBar(under: showsLargeTitle ? titleScroll : nil)
        .scrollContentBackground(.hidden)
        .background { PageDragListMarker(drag: drag) }
        .background(.surfacePrimary)
        .environment(\.defaultMinListRowHeight, 44)
        .environment(\.defaultMinListHeaderHeight, 0)
        // Never on more rows arriving: comparing every row and animating a window's insert makes a
        // long list hitch as it grows.
        .animation(reduceMotion ? nil : .desktopBase, value: store.rowChanges)
        .refreshable { await fetchEverything() }
        .onChange(of: sortMode, initial: true) { _, mode in store.listSort = mode }
    }

    /// In a task of its own: SwiftUI cancels a pull's task when the list redraws, which a fetch
    /// bringing pages in makes it do, and a cancelled fetch reports that sync failed.
    private func fetchEverything() async {
        let fetch = Task {
            async let devices: Void = deviceSync.fetchNow()
            async let calendarEvents = calendars.syncIfStale()
            _ = await (devices, calendarEvents)
            await store.refresh()
        }
        await fetch.value
    }

    @ViewBuilder
    private func openRows(nextDueId: String?, now: String) -> some View {
        if store.scope.isDateGrouped {
            ForEach(dateRows) { dateRow in
                switch dateRow {
                case .header(let title, let section):
                    sectionHeader(title, section: section)
                case .page(let page):
                    openRow(page, nextDueId: nextDueId, now: now)
                }
            }
        } else {
            ForEach(store.pages, id: \.id) { page in
                openRow(page, nextDueId: nextDueId, now: now)
            }
            .onMove(perform: canReorder ? { from, to in move(from: from, to: to) } : nil)
        }
    }

    private func openRow(_ page: PageSummary, nextDueId: String?, now: String) -> some View {
        let readsMoreAt = store.readMoreAt
        let dateTone = page.scheduledStart.map {
            RowDateTone.row(
                start: $0, end: page.scheduledEnd, isClosed: page.pageStatus.isClosed,
                isNextDue: page.id == nextDueId, now: now)
        }

        return row(page, dateTone: dateTone ?? .quiet)
            .onAppear {
                if page.id == readsMoreAt { Task { await store.loadMoreRows() } }
            }
    }

    private func row(_ page: PageSummary, dateTone: RowDateTone) -> some View {
        let facts = PageFacts(page)
        let isSelected = selection.contains(page.id)
        // The checkbox sits beside the link, not inside it: a Button in a link's label loses its tap.
        return HStack(alignment: .top, spacing: 0) {
            if isSelecting {
                SelectionMark(isSelected: isSelected)
            } else {
                CompletionToggle(pageTitle: page.title, status: page.pageStatus, priority: PagePriority(stored: page.priority)) { _ in
                    Task { await OccurrenceActions.toggleDone(facts, asking: route.pageActionsBinding, in: store) }
                }
            }
            PageRow(
                page: page, showsFolder: store.scope.isDateGrouped, dateTone: dateTone,
                dateActions: isSelecting ? nil : route.pageActionsBinding,
                comesBack: store.comingBack[page.id]
            )
                .accessibilityAddTraits(isSelecting && isSelected ? .isSelected : [])
        }
        .contentShape(Rectangle())
        .pageSource(.row(page.id))
        .modifier(
            SpokenPageRow(
                page: facts, detail: page.subtitle, dateTone: dateTone, showsFolder: store.scope.isDateGrouped,
                isSelected: isSelecting ? isSelected : nil, actions: route.pageActionsBinding
            ) {
                if isSelecting {
                    toggleSelection(page.id)
                } else if layout == .split {
                    route.openBeside(facts)
                } else {
                    route.open(page: page.id, from: .row(page.id), showing: facts)
                }
            })
        .modifier(OpensPage(page: facts, isEnabled: !isSelecting))
        .modifier(SelectsOnTap(isEnabled: isSelecting) { toggleSelection(page.id) })
        .listRowInsets(EdgeInsets(top: 0, leading: 6, bottom: 0, trailing: 16))
        .listRowBackground(
            drag.page?.id == page.id || (layout == .split && route.openPageId == page.id)
                ? Color.surfaceSelected : Color.surfacePrimary)
        .listRowSeparatorTint(.borderSecondary)
        .alignmentGuide(.listRowSeparatorLeading) { _ in 44 }
        .modifier(PageRowSwipe(page: facts, actions: route.pageActionsBinding))
        .contextMenu { PageActionsMenu(page: facts, state: route.pageActionsBinding) }
        .modifier(SchedulableRow(page: facts, isEnabled: !isSelecting && facts.canSendToDay))
    }

    private func sectionHeader(_ title: String, section: WorkspaceStore.Section) -> some View {
        let isOverdue = section.id == "overdue"
        let count = store.count(of: section)

        return HStack(spacing: 6) {
            HStack(spacing: 4) {
                Text(title)
                    .sectionLabelStyle()
                Text(verbatim: "· \(count)")
                    .font(.footnote)
                    .monospacedDigit()
                    .modifier(RollingCount(value: count))
                    .foregroundStyle(.textTertiary)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: "\(title), \(count)"))
            .accessibilityAddTraits(.isHeader)
            Spacer()
            if isOverdue && !isSelecting {
                if isMovingOverdue {
                    ProgressView().controlSize(.small)
                } else {
                    // No confirmation: the move is cheap, visible, and the notice carries the undo.
                    Button {
                        Task {
                            isMovingOverdue = true
                            defer { isMovingOverdue = false }
                            await store.moveOverdueToToday()
                        }
                    } label: {
                        Text("Move to today").touchTargetLabel()
                    }
                    .touchTargetControl()
                    .font(.pkUISm)
                    .foregroundStyle(.textAction)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, section.id == visibleSections.first?.id ? 10 : 22)
        .padding(.bottom, 2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.surfacePrimary)
        .listRowSeparator(.hidden)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    // MARK: - Finished work

    /// Collapsed and loaded only when opened: a folder's finished pages grow without limit.
    @ViewBuilder
    private var completedSection: some View {
        Button {
            withAnimation(reduceMotion ? nil : .pkQuick) { store.toggleCompleted() }
        } label: {
            HStack(spacing: 8) {
                Image(systemName: "chevron.right")
                    .symbolSize(11, weight: .semibold, beside: .subheadline)
                    .rotationEffect(.degrees(store.isCompletedExpanded ? 90 : 0))
                Text("Completed")
                    .font(.pkUI)
                if store.completedDone > 0 {
                    Text("\(store.completedDone)")
                        .font(.pkUISm)
                        .monospacedDigit()
                        .modifier(RollingCount(value: Int(store.completedDone)))
                        .foregroundStyle(.textTertiary)
                }
                Spacer()
            }
            .foregroundStyle(.textTertiary)
            .padding(.leading, 10)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(Color.surfacePrimary)
        .listRowSeparator(.hidden)
        .accessibilityLabel(completedTitle)
        .accessibilityValue(store.isCompletedExpanded ? "Expanded" : "Collapsed")

        if store.isCompletedExpanded {
            if store.completedPages.isEmpty {
                Group {
                    if store.hasLoadedCompleted {
                        Text("No completed pages")
                    } else {
                        Text("Loading…").appearsLate()
                    }
                }
                .font(.pkBodySm)
                .foregroundStyle(.textTertiary)
                .padding(.leading, 38)
                .listRowBackground(Color.surfacePrimary)
                .listRowSeparator(.hidden)
            } else {
                ForEach(store.completedPages, id: \.id) { page in
                    row(page, dateTone: .quiet)
                }
                if store.hasMoreCompleted {
                    Button("Show more completed") {
                        Task { await store.loadMoreCompleted() }
                    }
                    .font(.pkUI)
                    .foregroundStyle(.textAction)
                    .padding(.leading, 38)
                    .listRowBackground(Color.surfacePrimary)
                    .listRowSeparator(.hidden)
                }
            }
        }
    }

    private var isStarterFolder: Bool {
        guard case .folder(let id, _) = store.scope else { return false }
        return id == settings.starterFolderID
    }

    private var hasConnectedCalendar: Bool {
        store.folders.contains(where: \.isExternalCalendar)
    }

    /// The desktop's offer under its Start here list, in the same words, on two lines once large
    /// text no longer fits it on one.
    private var connectCalendarOffer: some View {
        let question = Text("Keep your events in another app?").foregroundStyle(.textTertiary)
        let action = Button {
            route.openCalendarAccountSettings()
        } label: {
            Text("Connect your calendar")
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlight(sideRoom: 8)
        }
        .foregroundStyle(.textAction)
        .buttonStyle(.plain)

        return ViewThatFits(in: .horizontal) {
            HStack(spacing: 4) { question; action }
            VStack(alignment: .leading, spacing: 0) { question; action }
        }
        .font(.pkBodySm)
        .padding(.top, 12)
        .listRowBackground(Color.surfacePrimary)
        .listRowSeparator(.hidden)
    }

    /// Shown once every open page is gone but some were finished or skipped. On Today a finished one
    /// was finished today, so the day is done. A folder isn't told it has no pages, since its
    /// finished ones are in it.
    @ViewBuilder
    private var nothingOpen: some View {
        let isDayDone = store.scope == .today && store.completedDone > 0
        if isDayDone {
            FinishedDayMessage(finished: Int(store.completedDone))
        } else {
            let isFolder = store.scope.isFolder
            EmptyState(isFolder ? String(localized: "Nothing open here") : emptyTitle, systemImage: emptyIcon) {
                EmptyView()
            }
        }
    }

    private var completedTitle: String {
        store.completedDone > 0
            ? String(localized: "Completed (\(store.completedDone))") : String(localized: "Completed")
    }

    // MARK: - Ordering

    private var visibleSections: [WorkspaceStore.Section] {
        orderedSections.filter { !$0.pages.isEmpty }
    }

    /// Today's or Upcoming's sections as one run of rows, so a page that changes section glides to its
    /// new place. With a run per section it would leave one and turn up in the other. The Inbox and
    /// folders keep a run of pages alone: List builds every row of a run whose rows can differ in
    /// kind, and those lists grow without limit.
    private enum DateRow: Identifiable {
        case header(String, WorkspaceStore.Section)
        case page(PageSummary)

        var id: String {
            switch self {
            case .header(_, let section): return "section:" + section.id
            case .page(let page): return page.id
            }
        }
    }

    private var dateRows: [DateRow] {
        visibleSections.flatMap { section in
            (section.title.map { [DateRow.header($0, section)] } ?? []) + section.pages.map(DateRow.page)
        }
    }

    private var orderedSections: [WorkspaceStore.Section] { store.sections }

    /// Only a manual order can be arranged by hand, as on the desktop, and a date view is always in
    /// schedule order.
    private var canReorder: Bool {
        guard sortMode == .manual else { return false }
        switch store.scope {
        case .inbox, .folder: return true
        case .today, .upcoming: return false
        }
    }

    private func move(from source: IndexSet, to destination: Int) {
        var arranged = store.pages
        guard let moved = source.first.map({ arranged[$0].id }) else { return }
        arranged.move(fromOffsets: source, toOffset: destination)
        guard let landed = arranged.firstIndex(where: { $0.id == moved }) else { return }
        let after = landed > 0 ? arranged[landed - 1].id : nil
        let before = landed + 1 < arranged.count ? arranged[landed + 1].id : nil
        Task { await store.movePage(moved, after: after, before: before) }
    }

    private var sortViewId: String {
        switch store.scope {
        case .today: return "today"
        case .upcoming: return "upcoming"
        case .inbox: return Preferences.inboxViewID
        case .folder(let id, _): return id
        }
    }

    private var sortMode: PageSort.Mode {
        settings.listSort(for: sortViewId, fallback: .unsorted(isCalendarFolder: isCalendarFolder))
    }

    private var sortBinding: Binding<PageSort.Mode> {
        Binding(get: { sortMode }, set: { settings.setListSort($0, for: sortViewId) })
    }

    // MARK: - Empty state

    private var isInboxHolding: Bool { store.scope == .inbox && store.listState == .read && !store.pages.isEmpty }

    /// The one place the app teaches capture: a sentence the parser reads, opening quick add with it.
    private var emptyState: some View {
        Group {
            if store.scope == .today && store.invitesFirstPage {
                FirstPageInvitation(offersCalendar: !hasConnectedCalendar)
            } else {
                emptyMessage
            }
        }
        .modifier(FillsAndScrolls())
        .refreshable { await fetchEverything() }
    }

    private var emptyMessage: some View {
        VStack(spacing: 20) {
            EmptyState(emptyTitle, systemImage: emptyIcon) {
                if let detail = emptyDescription { Text(detail) }
            }
            if let example = emptyExample {
                Button {
                    route.presentQuickAdd(from: store, under: .list)
                    route.quickAddPrefill = example
                } label: {
                    ExampleSentence(text: example)
                        .pointerHighlight(sideRoom: 8)
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 32)
                .accessibilityLabel("Try “\(example)”")
            }
        }
    }

    /// Chosen so that adding it lands in the view the reader is looking at.
    private var emptyExample: String? {
        switch store.scope {
        case .today: return "Call the dentist today at 3pm !high #health"
        case .upcoming: return "Review the budget Friday at 10am"
        case .inbox: return settings.inboxHasHeld ? nil : "Ideas for the garden #home"
        case .folder: return nil
        }
    }

    private var emptyIcon: String {
        switch store.scope {
        case .today: return "sun.max"
        case .upcoming: return "calendar"
        case .inbox: return "tray"
        case .folder: return isCalendarFolder ? "arrow.triangle.2.circlepath" : "doc.badge.plus"
        }
    }

    /// The desktop's words for the same screens, so an Inbox that was cleared isn't told it was never used.
    private var emptyTitle: String {
        switch store.scope {
        case .today: return String(localized: "Nothing scheduled for today")
        case .upcoming: return String(localized: "Nothing scheduled in the next 7 days")
        case .inbox:
            return settings.inboxHasHeld ? String(localized: "Inbox clear") : String(localized: "Nothing here yet")
        case .folder:
            return isCalendarFolder
                ? String(localized: "No synced events here yet") : String(localized: "No pages in this folder")
        }
    }

    private var emptyDescription: String? {
        switch store.scope {
        case .today:
            return String(localized: "Type a sentence and Pikos reads the date, time, priority and tags out of it.")
        case .upcoming: return nil
        case .inbox:
            return settings.inboxHasHeld
                ? String(localized: "Everything’s filed or dated.")
                : String(
                    localized: "Pages you haven’t filed or dated wait here. Swipe one left to send it to tomorrow, another day or a folder.")
        case .folder:
            return isCalendarFolder
                ? String(localized: "Events from this calendar will appear automatically.")
                : String(localized: "Tap + to create a new page.")
        }
    }

    private var isCalendarFolder: Bool {
        guard case .folder(let id, _) = store.scope else { return false }
        return store.folders.first(where: { $0.id == id })?.isExternalCalendar == true
    }

    // MARK: - Selecting several

    private var selectionBar: some View {
        HStack(spacing: 0) {
            verb("Complete", systemImage: TaskSymbol.done) {
                let pages = orderedSelection
                Task {
                    await store.completePages(pages)
                    route.leaveSelection()
                }
            }
            // A disabled Menu keeps drawing its label as enabled, so an empty selection gets a plain
            // disabled verb in its place.
            if selection.isEmpty {
                verb("When", systemImage: "calendar") {}
                verb("Move to folder", short: "Move", systemImage: "folder") {}
            } else {
                Menu {
                    WhenMenuItems(
                        onChoose: { schedule(to: $0.day()) },
                        onPickDate: { route.pageActions.sheet = .schedulePages(orderedSelection) },
                        onClear: { schedule(to: nil) })
                } label: {
                    verbLabel("When", systemImage: "calendar")
                }
                Menu {
                    Picker("Move to folder", selection: Binding(get: { String?.some("") }, set: { move(to: $0) })) {
                        FolderChoices(folders: store.fileableFolders)
                    }
                    .pickerStyle(.inline)
                } label: {
                    verbLabel("Move to folder", short: "Move", systemImage: "folder")
                }
            }
            verb(deleteSelectionTitle, short: "Delete", systemImage: "trash", role: .destructive) {
                let ids = orderedSelection.map(\.id)
                Task {
                    await store.trashPages(ids: ids)
                    route.leaveSelection()
                }
            }
            if selection.isEmpty {
                verb("More", systemImage: "ellipsis.circle") {}
            } else {
                Menu {
                    Button {
                        let pages = orderedSelection
                        Task {
                            await store.skipPages(pages)
                            route.leaveSelection()
                        }
                    } label: {
                        Label("Skip", systemImage: TaskSymbol.skipped)
                    }
                    .disabled(!orderedSelection.contains { PageFacts($0).canSkip })
                    // Nothing ticked: the selected pages can each have a different priority.
                    Picker(selection: Binding(get: { Int64(-1) }, set: { setPriority($0) })) {
                        PriorityChoices()
                    } label: {
                        Label("Priority", systemImage: "flag")
                    }
                    .pickerStyle(.menu)
                } label: {
                    verbLabel("More", systemImage: "ellipsis.circle")
                }
            }
        }
        .padding(.horizontal, 8)
        .frame(height: ShellBar.height)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .floatingSurface(in: Capsule())
        .padding(.horizontal, 16)
        .padding(.bottom, 4)
    }

    private func verb(
        _ title: LocalizedStringKey, short: LocalizedStringKey? = nil, systemImage: String,
        role: ButtonRole? = nil, action: @escaping () -> Void
    ) -> some View {
        Button(role: role, action: action) {
            verbLabel(title, short: short, systemImage: systemImage, isDestructive: role == .destructive)
        }
        .buttonStyle(.plain)
        .disabled(selection.isEmpty)
    }

    /// `short` is drawn in place of `title` when two lines of it don't fit, as at the largest text
    /// sizes; VoiceOver always reads `title`.
    private func verbLabel(
        _ title: LocalizedStringKey, short: LocalizedStringKey? = nil, systemImage: String,
        isDestructive: Bool = false
    ) -> some View {
        VStack(spacing: 3) {
            VerbIcon(systemImage: systemImage)
            ViewThatFits(in: .vertical) {
                Text(title)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                Text(short ?? title)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .font(.system(.caption2, weight: .medium))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(title))
        .foregroundStyle(
            selection.isEmpty
                ? Color.textDisabled : (isDestructive ? Color.statusOverdue : Color.textSecondary)
        )
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
        .pointerHighlight(in: Capsule())
    }

    private var canSelect: Bool {
        !store.pages.isEmpty || store.completedTotal > 0
    }

    private var selectable: [PageSummary] {
        visibleSections.flatMap(\.pages) + (store.isCompletedExpanded ? store.completedPages : [])
    }

    private var orderedSelection: [PageSummary] {
        selectable.filter { selection.contains($0.id) }
    }

    private func enterSelection() {
        route.selectedPageIds = []
        route.isSelectingPages = true
    }

    private func toggleSelection(_ id: String) {
        route.selectedPageIds.formSymmetricDifference([id])
    }

    private func schedule(to day: String?) {
        let pages = orderedSelection
        Task {
            await store.schedulePages(pages, to: day)
            route.leaveSelection()
        }
    }

    private var deleteSelectionTitle: LocalizedStringKey {
        switch selection.count {
        case 0: return "Delete"
        case 1: return "Delete 1 page"
        default: return "Delete \(selection.count) pages"
        }
    }

    private func setPriority(_ stored: Int64) {
        let pages = orderedSelection.map { PageFacts($0) }
        Task {
            await store.changePriority(of: pages, to: PagePriority(stored: stored))
            route.leaveSelection()
        }
    }

    private func move(to folderId: String?) {
        let pages = orderedSelection
        Task {
            await store.movePages(pages, toFolder: folderId)
            route.leaveSelection()
        }
    }
}

/// A select bar verb's symbol. A view of its own so its height is scaled inside the bar's text size cap.
private struct VerbIcon: View {
    let systemImage: String

    /// One height for every symbol, or a taller one pushes its label below the others.
    @ScaledMetric(relativeTo: .body) private var height: CGFloat = 22

    var body: some View {
        Image(systemName: systemImage)
            .symbolSize(17, beside: .body)
            .frame(height: height)
    }
}

/// A tap on a row opens its page: pushed over the list on a phone, and in the three panels put in
/// place of whatever the detail column holds, which a link in the list's column cannot reach.
private struct OpensPage: ViewModifier {
    let page: PageFacts
    let isEnabled: Bool

    @Environment(Route.self) private var route
    @Environment(\.shellLayout) private var layout

    func body(content: Content) -> some View {
        if !isEnabled {
            content
        } else if layout == .split {
            content.onTapGesture { route.openBeside(page) }
        } else {
            content.background {
                NavigationLink(value: Route.Destination.page(page.id, from: .row(page.id), showing: page)) { EmptyView() }
                    .opacity(0)
            }
        }
    }
}

/// In select mode a tap anywhere on a row selects it. Absent otherwise: even a simultaneous tap kept
/// a row in the three panels from opening its page.
private struct SelectsOnTap: ViewModifier {
    let isEnabled: Bool
    let onToggle: () -> Void

    func body(content: Content) -> some View {
        if isEnabled {
            content.onTapGesture(perform: onToggle)
        } else {
            content
        }
    }
}

private struct SchedulableRow: ViewModifier {
    let page: PageFacts
    let isEnabled: Bool

    @Environment(PageDragSession.self) private var drag

    func body(content: Content) -> some View {
        let _ = drag.endings
        if isEnabled {
            content.onDrag {
                drag.itemProvider(for: page)
            } preview: {
                PageDragPreview(title: page.title, status: page.pageStatus)
            }
        } else {
            content
        }
    }
}

/// A quick-add line with the parts the parser reads out of it picked out, the way the chips will be.
struct ExampleSentence: View {
    let text: String

    var body: some View {
        VStack(spacing: 6) {
            Text("Try")
                .sectionLabelStyle()
            styled
                .font(.pkBodySm)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(.surfaceSecondary, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(.borderSecondary, lineWidth: 1))
    }

    private var styled: Text {
        text.split(separator: " ", omittingEmptySubsequences: false).enumerated().reduce(Text("")) {
            partial, item in
            let word = String(item.element)
            let piece = Text(item.offset == 0 ? word : " " + word)
            if word.hasPrefix("!") { return partial + piece.foregroundColor(.textDueSoon) }
            if word.hasPrefix("#") || word.hasPrefix("~") { return partial + piece.foregroundColor(.textTertiary) }
            if Self.dateWords.contains(word.lowercased()) || word.lowercased().hasSuffix("pm")
                || word.lowercased().hasSuffix("am") || word == "at"
            {
                return partial + piece.foregroundColor(.textAction)
            }
            return partial + piece.foregroundColor(.textPrimary)
        }
    }

    private static let dateWords: Set<String> = [
        "today", "tomorrow", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
    ]
}

/// What a finished day added up to, and what tomorrow starts with, which See tomorrow opens.
private struct FinishedDayMessage: View {
    let finished: Int

    @Environment(WorkspaceStore.self) private var store

    var body: some View {
        EmptyState(
            String(localized: "All done for today"), systemImage: "sun.max", turnsIn: store.hasJustTickedToday
        ) {
            Text(FinishedDay.finished(finished))
            if let tomorrow = store.tomorrowLine {
                Text(tomorrow)
                Button {
                    store.scope = .upcoming
                } label: {
                    Text("See tomorrow").touchTargetLabel()
                }
                .touchTargetControl()
                .buttonStyle(.borderless)
                .foregroundStyle(.textAction)
                .padding(.top, 8)
            }
        }
        .onAppear { FeedbackRecord.note(store.tomorrowLine ?? "no tomorrow", in: .moved) }
    }
}
