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
    /// The room the header shares with the document, zero until it's measured.
    let pageSize: CGSize
    let onFocusBody: () -> Void

    enum Field: Hashable {
        case title
        case subtitle
    }

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(\.scenePhase) private var scenePhase

    @Environment(SettingsStore.self) private var settings
    @Environment(ReminderScheduler.self) private var scheduler
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.legibilityWeight) private var legibilityWeight
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @DifferentiatesWithoutColor private var marksLate

    /// `page` only catches up with a save as typed at the next refresh.
    @State private var title = SavedAsTyped("")
    @State private var subtitle = SavedAsTyped("")
    @State private var showsEveryDetail = false

    /// The tick as the status chip last set it, ahead of the page being read again. The list holds
    /// a ticked row for a beat before it re-reads, and a chip that waited on that would take about a
    /// second to fill. Cleared when the stored status changes, so a change from sync
    /// still shows.
    @State private var tickedTo: PageStatus?

    /// A date of this page ticked while it's open.
    @State private var dateDone: WorkspaceStore.DateCompletion?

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

            // Any other change of date takes it away.
            if let dateDone, dateDone.next == page.scheduledStart {
                dateDoneNote(dateDone)
                    .padding(.top, 8)
                    .transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .pkQuick, value: page.scheduledStart)
        .animation(reduceMotion ? nil : .pkQuick, value: dateDone)
        .padding(.horizontal, Self.sideRoom)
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
        .onChange(of: store.lastCompletion) { _, completion in
            if let completion, completion.pageId == page.id { dateDone = completion }
        }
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

    private static let sideRoom: CGFloat = 20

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
            .frame(maxHeight: pageSize.height > 0 ? pageSize.height * Self.chipsShareAtLargeText : .infinity)
            .fixedSize(horizontal: false, vertical: true)
        } else {
            chips
        }
    }

    @ViewBuilder
    private var chips: some View {
        if page.scheduledStart == nil {
            chips(now: Date())
        } else {
            // The page on now changes as times pass.
            TimelineView(.everyMinute) { context in chips(now: context.date) }
        }
    }

    /// Wraps rather than scrolls sideways, since chips cut off at the edge hide the priority and every
    /// tag. At accessibility sizes it folds to its first chip and More, or it fills the screen before
    /// the document starts.
    private func chips(now: Date) -> some View {
        let folds = typeSize.isAccessibilitySize && !showsEveryDetail
        let when = page.scheduledStart.map { shownWhen($0, now: now) }
        let fit = chipRows(when: when)

        return FlowLayout(spacing: DetailChip.gap, lineSpacing: DetailChip.gap) {
            statusChip
            if folds {
                moreButton
            } else {
                folderChip(isCut: fit.cutsFolder)
                whenChip(when, hidesEnd: fit.hidesEndTime)
                if let start = page.scheduledStart {
                    ReminderChip(
                        pageId: page.id, isAllDay: CalendarGeometry.isAllDay(start), reminders: $reminders)
                }
                repeatChip(isIcon: fit.repeatIsIcon)
                priorityChip(isIcon: fit.priorityIsIcon)
                tagChips(fit.tags)
            }
        }
        .overlay(alignment: .bottomLeading) {
            if fit.tags == .hidden && !folds { spokenTags }
        }
    }

    /// A folder's chip once its name is cut.
    private static let cutFolderWidth: CGFloat = 186

    private func chipRows(when: ShownWhen?) -> ChipRows {
        let width = pageSize.width - 2 * Self.sideRoom
        let isMeasured = width > 0
        guard isMeasured, !typeSize.isAccessibilitySize else { return .whole(tagCount: page.tags.count) }

        return ChipRows.fitting(chipWidths(when: when), in: width, gap: DetailChip.gap)
    }

    private func chipWidths(when: ShownWhen?) -> ChipRows.Widths {
        let traits = UITraitCollection { traits in
            traits.preferredContentSizeCategory = UIContentSizeCategory(typeSize)
            traits.legibilityWeight = legibilityWeight == .bold ? .bold : .regular
        }
        func width(_ chip: DetailChip, isHalf: Bool = false) -> CGFloat {
            chip.width(in: traits, isHalf: isHalf, marksLate: marksLate)
        }
        func whenWidth(hidesEnd: Bool) -> CGFloat? {
            guard let when else { return page.scheduleLocked ? nil : width(DetailChip(.date(nil))) }
            if page.scheduleLocked { return width(DetailChip(when.dayAndTime(hidesEnd: hidesEnd))) }

            return width(DetailChip(when.date), isHalf: true) + DetailChip.ruleWidth
                + width(DetailChip(when.timeOfDay(hidesEnd: hidesEnd)), isHalf: true)
        }

        let folder = width(DetailChip(folderDetail))
        let priority = PageDetail.priority(PagePriority(stored: page.priority))

        return ChipRows.Widths(
            status: width(DetailChip(.status(status))), folder: folder,
            cutFolder: min(folder, Self.cutFolderWidth), when: whenWidth(hidesEnd: false),
            whenWithoutEnd: whenWidth(hidesEnd: true), reminder: page.scheduledStart.map { reminderWidth($0, width) },
            repeats: repeatDetail.map { width(DetailChip($0)) }, repeatIcon: repeatDetail.map { width(DetailChip(iconOf: $0)) },
            priority: width(DetailChip(priority)), priorityIcon: width(DetailChip(iconOf: priority)),
            tags: page.tags.map { width(DetailChip(tag: $0)) }, moreTags: { width(DetailChip(moreTags: $0)) },
            tagCount: width(page.tags.isEmpty ? DetailChip(.tags([])) : DetailChip(tagCount: page.tags.count)))
    }

    /// At least a set bell's. The page's own reminders are read after its first frame, and the rows
    /// would move if the bell were wider then.
    private func reminderWidth(_ start: String, _ width: (DetailChip, Bool) -> CGFloat) -> CGFloat {
        let detail = PageDetail.reminder(
            reminders, isAllDay: CalendarGeometry.isAllDay(start), settings: settings, scheduler: scheduler)

        return max(width(DetailChip(detail), false), width(DetailChip(.reminder(.own, spoken: "")), false))
    }

    /// Mirror of the desktop's `DateDoneNote`.
    private func dateDoneNote(_ completion: WorkspaceStore.DateCompletion) -> some View {
        Label {
            Text(
                DayLabel.dateDone(
                    completion.date, count: completion.count, next: completion.next,
                    today: DayLabel.today(now: route.today))
            )
            .foregroundStyle(.textPrimary)
        } icon: {
            Image(systemName: "checkmark.circle").foregroundStyle(.statusDone)
        }
        .font(.pkBodySm)
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.statusDone.opacity(0.10), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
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
    private func folderChip(isCut: Bool) -> some View {
        Group {
            if page.scheduleLocked {
                lockedChip(folderDetail)
            } else {
                chip(folderDetail) { actions.sheet = .folder(page) }
            }
        }
        .modifier(CutToWidth(width: isCut ? Self.cutFolderWidth : nil))
    }

    private var folderDetail: PageDetail {
        let folder = page.folderId.flatMap { id in store.folders.first { $0.id == id } }
        guard let folder else { return .inbox }

        return folder.isExternalCalendar
            ? .calendar(name: folder.name) : .folder(name: folder.name, color: Color(hex: folder.color))
    }

    /// A set date's words, with its time written whole and as its start alone.
    private struct ShownWhen {
        let day: String
        let time: String?
        let start: String?
        let tone: RowDateTone

        var date: PageDetail { .date(day, tone: tone) }

        func timeOfDay(hidesEnd: Bool) -> PageDetail { .time(hidesEnd ? start : time, tone: tone) }

        /// The one chip a calendar's page has for both.
        func dayAndTime(hidesEnd: Bool) -> PageDetail {
            // "Now, until 3:00pm" has said the time.
            if tone == .now { return date }

            return .date([day, hidesEnd ? start : time].compactMap { $0 }.joined(separator: ", "), tone: tone)
        }
    }

    private func shownWhen(_ start: String, now: Date) -> ShownWhen {
        let end = page.scheduledEnd
        let tone = RowDateTone.chip(
            start: start, end: end, isClosed: status.isClosed, now: WallClockDay.instant(from: now))
        let day =
            tone == .now
            ? RowDate(start: start, end: end).untilEnd(today: route.today)
            : DayLabel.chip(start: start, end: end, today: route.today)

        return ShownWhen(
            day: day, time: ClockTime.chip(start: start, end: end), start: ClockTime.string(of: start), tone: tone)
    }

    @ViewBuilder
    private func whenChip(_ when: ShownWhen?, hidesEnd: Bool) -> some View {
        if let when, page.scheduleLocked {
            lockedChip(when.dayAndTime(hidesEnd: false), drawn: DetailChip(when.dayAndTime(hidesEnd: hidesEnd)))
        } else if let when {
            DateAndTimeChip(isSet: true) {
                chip(when.date) { actions.sheet = .schedule(page) }
            } time: {
                chip(when.timeOfDay(hidesEnd: false), drawn: DetailChip(when.timeOfDay(hidesEnd: hidesEnd))) {
                    actions.sheet = .time(page)
                }
            }
        } else if !page.scheduleLocked {
            chip(.date(nil)) { actions.sheet = .schedule(page) }
        }
    }

    /// Nil for a calendar's page that doesn't repeat, which has no chip for it.
    private var repeatDetail: PageDetail? {
        guard page.scheduleLocked else { return .repeats(repeatLabel) }

        return repeatLabel.map { .repeats(RepeatLabel(short: $0.full, full: $0.full)) }
    }

    @ViewBuilder
    private func repeatChip(isIcon: Bool) -> some View {
        if let repeatDetail {
            let drawn = isIcon ? DetailChip(iconOf: repeatDetail) : DetailChip(repeatDetail)
            if page.scheduleLocked {
                lockedChip(repeatDetail, drawn: drawn)
            } else {
                chip(repeatDetail, drawn: drawn) { actions.sheet = .repeatRule(page) }
            }
        }
    }

    private func priorityChip(isIcon: Bool) -> some View {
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
            (isIcon ? DetailChip(iconOf: detail) : DetailChip(detail)).touchLabel
        }
        .detailControl(detail)
        // A plain button fades itself when it's off, and a menu doesn't.
        .opacity(isEnabled ? 1 : 0.5)
    }

    /// The last chip says every tag, and the names before it are drawn only, so VoiceOver meets the
    /// tags once however many are shown.
    @ViewBuilder
    private func tagChips(_ shown: ChipRows.Tags) -> some View {
        let all = PageDetail.tags(page.tags)

        switch shown {
        case .named(let count) where count > 0 && !typeSize.isAccessibilitySize:
            let left = page.tags.count - count
            ForEach(Array(page.tags.prefix(count).enumerated()), id: \.element) { index, tag in
                let isLast = left == 0 && index == count - 1
                chip(all, drawn: DetailChip(tag: tag), onTap: openTags)
                    .accessibilityHidden(!isLast)
            }
            if left > 0 { chip(all, drawn: DetailChip(moreTags: left), onTap: openTags) }
        case .counted where !page.tags.isEmpty:
            chip(all, drawn: DetailChip(tagCount: page.tags.count), onTap: openTags)
        case .named, .counted: chip(all, onTap: openTags)
        case .hidden: EmptyView()
        }
    }

    /// The tags for VoiceOver when the rows have no room for their chip.
    private var spokenTags: some View {
        Color.clear
            .frame(height: 1)
            .allowsHitTesting(false)
            .accessibilityElement()
            .accessibilityLabel(PageDetail.tags(page.tags).spokenLabel)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction(.default, openTags)
    }

    private func openTags() { actions.sheet = .tags(page) }

    /// `drawn` is what the chip shows when that is less than the detail, which is said whole.
    private func chip(_ detail: PageDetail, drawn: DetailChip? = nil, onTap: @escaping () -> Void) -> some View {
        Button(action: onTap) {
            (drawn ?? DetailChip(detail)).touchLabel
        }
        .buttonStyle(.plain)
        .detailControl(detail)
    }

    /// A detail the page's calendar owns, which reads and doesn't open.
    private func lockedChip(_ detail: PageDetail, drawn: DetailChip? = nil) -> some View {
        (drawn ?? DetailChip(detail))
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

/// A flexible frame with a maximum fills up to it, so a view that isn't cut can't have one.
private struct CutToWidth: ViewModifier {
    let width: CGFloat?

    func body(content: Content) -> some View {
        if let width {
            content.frame(maxWidth: width, alignment: .leading)
        } else {
            content
        }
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
