import PikosCore
import PikosSupport
import SwiftUI

/// The desktop's page header on a phone: title, a subtitle if the page has one, and the page's details
/// as chips.
///
/// Title and subtitle are edited in place, saved as they're typed so iCloud carries them while the
/// field still has the keyboard, and committed when it lets go, which refreshes the list. A page a
/// calendar owns keeps its title read-only, as the desktop does; its subtitle, status, priority and
/// tags stay the reader's.
struct EditorHeader: View {
    let page: PageFacts
    /// The rule in words, nil for a page that doesn't repeat.
    let repeatLabel: RepeatLabel?
    @Binding var actions: PageActionState
    @Binding var reminders: PageReminders
    var focus: FocusState<Field?>.Binding
    /// The room the header shares with the document, 0 until it's measured.
    let pageHeight: CGFloat
    let onFocusBody: () -> Void

    enum Field: Hashable {
        case title
        case subtitle
    }

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(\.scenePhase) private var scenePhase

    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.isEnabled) private var isEnabled

    /// `page` only catches up with a save as typed at the next refresh.
    @State private var title = SavedAsTyped("")
    @State private var subtitle = SavedAsTyped("")
    @State private var showsEveryDetail = false

    /// The tick as the status chip last set it, ahead of the page being read again. The list holds
    /// a ticked row for a beat before it re-reads, and a chip that waited on that would take about a
    /// second to fill. Cleared when the stored status changes, so a change from sync
    /// still shows.
    @State private var tickedTo: PageStatus?

    private var status: PageStatus {
        tickedTo ?? store.shownStatus(of: page.id, start: page.scheduledStart, stored: page.pageStatus)
    }

    private var hasSubtitle: Bool { !subtitle.trimmed.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            TextField(
                "Untitled", text: $title.typed.returnSubmits(leaveTitle),
                prompt: .placeholder("Untitled"), axis: .vertical
            )
            .focused(focus, equals: .title)
            .modifier(MarksWhereItIsCut(text: title.typed, lines: 4, isEditing: focus.wrappedValue == .title))
            .font(.pkDisplay)
            .tracking(-0.4)
            .foregroundStyle(status.isClosed ? Color.textTertiary : Color.textPrimary)
            .lineLimit(1...4)
            .submitLabel(.next)
            .disabled(page.scheduleLocked)
            .accessibilityLabel("Title")

            if hasSubtitle || focus.wrappedValue == .subtitle {
                TextField(
                    "Subtitle", text: $subtitle.typed.returnSubmits { focus.wrappedValue = nil },
                    prompt: Text(verbatim: ""), axis: .vertical
                )
                .focused(focus, equals: .subtitle)
                .modifier(
                    MarksWhereItIsCut(text: subtitle.typed, lines: 3, isEditing: focus.wrappedValue == .subtitle))
                .font(.pkBody)
                .foregroundStyle(.textSecondary)
                .lineLimit(1...3)
                .submitLabel(.done)
                .accessibilityLabel("Subtitle")
            }

            details
                .padding(.top, 8)
        }
        .padding(.horizontal, 20)
        .padding(.top, 4)
        .padding(.bottom, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottom) {
            Rectangle().fill(.borderSecondary).frame(height: 1)
        }
        .background(.surfacePrimary)
        .onAppear {
            title = SavedAsTyped(page.title)
            subtitle = SavedAsTyped(page.subtitle ?? "")
        }
        .onChange(of: page.status) { _, _ in tickedTo = nil }
        .onChange(of: page.title) { _, new in
            title.reread(new, isEditing: focus.wrappedValue == .title)
        }
        .onChange(of: page.subtitle) { _, new in
            subtitle.reread(new ?? "", isEditing: focus.wrappedValue == .subtitle)
        }
        .saveWhileTyping(title.typed) {
            guard focus.wrappedValue == .title else { return }
            await saveTypedTitle()
        }
        .saveWhileTyping(subtitle.typed) {
            guard focus.wrappedValue == .subtitle else { return }
            await saveTypedSubtitle()
        }
        .onChange(of: focus.wrappedValue) { old, _ in
            switch old {
            case .title: commitTitle()
            case .subtitle: commitSubtitle()
            case nil: break
            }
        }
        .onDisappear {
            commitTitle()
            commitSubtitle()
        }
        // Leaving the app keeps focus where it was, so neither commit above would run, and a
        // suspended app may never come back to run them.
        .onChange(of: scenePhase) { _, phase in
            guard phase != .active else { return }
            commitTitle()
            commitSubtitle()
        }
    }

    private func leaveTitle() {
        if hasSubtitle { focus.wrappedValue = .subtitle } else { onFocusBody() }
    }

    // MARK: - Details

    /// Past this the chips scroll: all of them at the largest text would push the title under the bar
    /// and the last chip off the screen.
    private static let chipsShareAtLargeText = 0.45

    @ViewBuilder
    private var details: some View {
        if typeSize.isAccessibilitySize {
            ViewThatFits(in: .vertical) {
                chips
                ScrollView { chips.frame(maxWidth: .infinity, alignment: .leading) }
            }
            .frame(maxHeight: pageHeight > 0 ? pageHeight * Self.chipsShareAtLargeText : .infinity)
            .fixedSize(horizontal: false, vertical: true)
        } else {
            chips
        }
    }

    /// Wraps rather than scrolls sideways, since chips cut off at the edge hide the priority and every
    /// tag. At accessibility sizes it folds to its first chip and More, or it fills the screen before
    /// the document starts.
    private var chips: some View {
        let folds = typeSize.isAccessibilitySize && !showsEveryDetail

        return FlowLayout(spacing: DetailChip.gap, lineSpacing: DetailChip.gap) {
            statusChip
            if folds {
                moreButton
            } else {
                folderChip
                whenChip
                if let start = page.scheduledStart {
                    ReminderChip(
                        pageId: page.id, isAllDay: CalendarGeometry.isAllDay(start), reminders: $reminders)
                }
                repeatChip
                priorityChip
                tagsChip
            }
        }
    }

    private var moreButton: some View {
        Button {
            showsEveryDetail = true
        } label: {
            Text("More")
                .font(.pkChip)
                .foregroundStyle(.textAction)
                .padding(.vertical, 9)
                .padding(.leading, 6)
                .touchTargetLabel()
        }
        .touchTargetControl()
        .buttonStyle(.plain)
    }

    private var statusChip: some View {
        let detail = PageDetail.status(status)

        return Button(action: toggleDone) {
            DetailChip(detail).touchLabel
        }
        .buttonStyle(.plain)
        .detailControl(detail)
        .completionSpoken(pageTitle: title.typed, status: status, value: detail.spokenLabel)
    }

    @ViewBuilder
    private var folderChip: some View {
        if page.scheduleLocked {
            lockedChip(folderDetail)
        } else {
            chip(folderDetail) { actions.sheet = .folder(page) }
        }
    }

    private var folderDetail: PageDetail {
        let folder = page.folderId.flatMap { id in store.folders.first { $0.id == id } }
        guard let folder else { return .inbox }

        return folder.isExternalCalendar
            ? .calendar(name: folder.name) : .folder(name: folder.name, color: Color(hex: folder.color))
    }

    @ViewBuilder
    private var whenChip: some View {
        if let start = page.scheduledStart {
            // The page on now changes as times pass.
            TimelineView(.everyMinute) { context in dateAndTime(start, now: context.date) }
        } else if !page.scheduleLocked {
            chip(.date(nil)) { actions.sheet = .schedule(page) }
        }
    }

    @ViewBuilder
    private func dateAndTime(_ start: String, now: Date) -> some View {
        let end = page.scheduledEnd
        let tone = RowDateTone.chip(
            start: start, end: end, isClosed: status.isClosed, now: WallClockDay.instant(from: now))
        let isOnNow = tone == .now
        let time = ClockTime.chip(start: start, end: end)
        let day =
            isOnNow
            ? RowDate(start: start, end: end).untilEnd(today: route.today)
            : DayLabel.chip(start: start, end: end, today: route.today)

        if page.scheduleLocked {
            let dayAndTime = [day, time].compactMap { $0 }.joined(separator: ", ")
            lockedChip(.date(isOnNow ? day : dayAndTime, tone: tone))
        } else {
            DateAndTimeChip(isSet: true) {
                chip(.date(day, tone: tone)) { actions.sheet = .schedule(page) }
            } time: {
                chip(.time(time, tone: tone)) { actions.sheet = .time(page) }
            }
        }
    }

    @ViewBuilder
    private var repeatChip: some View {
        if !page.scheduleLocked {
            chip(.repeats(repeatLabel)) { actions.sheet = .repeatRule(page) }
        } else if let repeatLabel {
            lockedChip(.repeats(RepeatLabel(short: repeatLabel.full, full: repeatLabel.full)))
        }
    }

    private var priorityChip: some View {
        let priority = PagePriority(stored: page.priority)
        let detail = PageDetail.priority(priority)

        return Menu {
            Picker(
                "Priority",
                selection: Binding(
                    get: { priority?.stored ?? 0 },
                    set: { setPriority(PagePriority(stored: $0)?.value) })
            ) {
                PriorityChoices()
            }
            .pickerStyle(.inline)
        } label: {
            DetailChip(detail).touchLabel
        }
        .detailControl(detail)
        // A plain button fades itself when it's off, and a menu doesn't.
        .opacity(isEnabled ? 1 : 0.5)
    }

    private var tagsChip: some View {
        chip(.tags(page.tags)) { actions.sheet = .tags(page) }
    }

    private func chip(_ detail: PageDetail, onTap: @escaping () -> Void) -> some View {
        Button(action: onTap) {
            DetailChip(detail).touchLabel
        }
        .buttonStyle(.plain)
        .detailControl(detail)
    }

    /// A detail the page's calendar owns, which reads and doesn't open.
    private func lockedChip(_ detail: PageDetail) -> some View {
        DetailChip(detail)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(detail.spokenLabel)
    }

    // MARK: - Writes

    /// An empty title isn't saved as typed, so clearing the field to retype it doesn't name the
    /// page nothing on the other devices meanwhile.
    private func saveTypedTitle() async {
        let trimmed = title.trimmed
        guard !page.scheduleLocked, !trimmed.isEmpty, title.hasUnsavedTyping else { return }

        title.startSaving(trimmed)
        let isSaved = await store.saveTypedHeader(pageId: page.id, edit: PageEdit(title: trimmed))
        title.finishSaving(trimmed, succeeded: isSaved)

        // Leaving the field while the save was out had nothing to commit.
        let wasLeftMeanwhile = focus.wrappedValue != .title && title.trimmed == trimmed
        if !isSaved && wasLeftMeanwhile { commitTitle() }
    }

    private func saveTypedSubtitle() async {
        let trimmed = subtitle.trimmed
        guard subtitle.hasUnsavedTyping else { return }

        subtitle.startSaving(trimmed)
        let isSaved = await store.saveTypedHeader(pageId: page.id, edit: PageEdit(subtitle: trimmed))
        subtitle.finishSaving(trimmed, succeeded: isSaved)

        // Leaving the field while the save was out had nothing to commit.
        let wasLeftMeanwhile = focus.wrappedValue != .subtitle && subtitle.trimmed == trimmed
        if !isSaved && wasLeftMeanwhile { commitSubtitle() }
    }

    /// A title already saved as typed is only refreshed, not written again: a rewrite of the same
    /// title still stamps its sync clock, and could beat a newer one from another device.
    private func commitTitle() {
        let trimmed = title.trimmed
        guard !page.scheduleLocked, !trimmed.isEmpty else {
            if trimmed.isEmpty { title.typed = title.stored }
            return
        }

        if title.hasUnsavedTyping {
            Task { await store.renamePage(id: page.id, to: trimmed) }
        } else if trimmed != page.title {
            Task { await store.refresh() }
        }
    }

    private func commitSubtitle() {
        let trimmed = subtitle.trimmed
        if subtitle.hasUnsavedTyping {
            Task { await store.setSubtitle(pageId: page.id, to: trimmed) }
        } else if trimmed != (page.subtitle ?? "") {
            Task { await store.refresh() }
        }
    }

    private func toggleDone() {
        let done = !status.isClosed
        // A repeating page advances instead of finishing, so it waits for the write.
        if !page.isRecurring { tickedTo = done ? .done : .open }

        Task {
            if page.isRecurring {
                await OccurrenceActions.toggleDone(page, asking: $actions, in: store)
            } else {
                await store.setStatus(pageId: page.id, done: done)
            }
            tickedTo = await store.page(id: page.id)?.pageStatus
        }
    }

    private func setPriority(_ priority: Priority?) {
        Task { await store.setPriority(pageId: page.id, priority: priority) }
    }
}

/// Ends a field's last line in "…" when its words run past it, until it's being typed in. A text field
/// cuts them off with no sign that there are more.
private struct MarksWhereItIsCut: ViewModifier {
    let text: String
    let lines: Int
    let isEditing: Bool

    @State private var fieldHeight: CGFloat = 0
    @State private var fullHeight: CGFloat = 0

    func body(content: Content) -> some View {
        let isCut = fullHeight > fieldHeight + 1

        content
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { fieldHeight = $0 }
            .background(alignment: .top) {
                Text(text)
                    .lineLimit(nil)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { fullHeight = $0 }
                    .hidden()
            }
            .overlay {
                if isCut && !isEditing {
                    Text(text)
                        .lineLimit(lines)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                        .background(.surfacePrimary)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
    }
}
