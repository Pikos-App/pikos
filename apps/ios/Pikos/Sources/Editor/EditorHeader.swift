import PikosCore
import PikosSupport
import SwiftUI

/// The desktop's page header on a phone: title, subtitle, and the byline under them.
///
/// Title and subtitle are edited in place, saved as they're typed so iCloud carries them while the
/// field still has the keyboard, and committed when it lets go, which refreshes the list. A page a
/// calendar owns keeps its title read-only, as the desktop does; its subtitle, status, priority and
/// tags stay the reader's.
struct EditorHeader: View {
    let page: Page
    /// The rule in words, nil for a page that doesn't repeat.
    let repeatLabel: RepeatLabel?
    @Binding var actions: PageActionState
    @Binding var reminders: PageReminders
    var focus: FocusState<Field?>.Binding

    enum Field: Hashable {
        case title
        case subtitle
    }

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(\.scenePhase) private var scenePhase

    @Environment(\.dynamicTypeSize) private var typeSize

    /// `page` only catches up with a save as typed at the next refresh.
    @State private var title = SavedAsTyped("")
    @State private var subtitle = SavedAsTyped("")
    @State private var isBylineOpen = false

    /// The tick as the box was last set here, ahead of the page being read again. The list holds
    /// a ticked row for a beat before it re-reads, and the page waited on that re-read, so the box
    /// took about a second to fill. Cleared when the stored status changes, so a change from sync
    /// still shows.
    @State private var tickedTo: PageStatus?

    @ScaledMetric(relativeTo: .title) private var checkboxSide: CGFloat = 26

    /// Where the checkbox sits to be centred on the title's first line, at the reader's text size.
    private var checkboxTop: CGFloat {
        max(0, (UIFont.preferredFont(forTextStyle: .title1).lineHeight - checkboxSide) / 2)
    }

    private var facts: PageFacts { PageFacts(page) }
    private var status: PageStatus { tickedTo ?? facts.pageStatus }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            // The list's checkbox, beside the title as it is beside a row's.
            // Top-aligned with the box centred on the first line, not on a shared baseline: an empty
            // field has no baseline of its own, so "Untitled" fell below the box.
            HStack(alignment: .top, spacing: 10) {
                CompletionToggle(
                    pageTitle: title.typed, status: status, priority: PagePriority(stored: page.priority), textStyle: .title
                ) { done in
                    // A repeating page advances instead of finishing, so it waits for the write.
                    if !facts.isRecurring { tickedTo = done ? .done : .open }
                    Task {
                        if facts.isRecurring {
                            await OccurrenceActions.toggleDone(facts, asking: $actions, in: store)
                        } else {
                            await store.setStatus(pageId: page.id, done: done)
                        }
                        tickedTo = await store.page(id: page.id)?.pageStatus
                    }
                }
                .frame(width: checkboxSide, height: checkboxSide)
                .padding(.top, checkboxTop)
                .padding(.leading, -4)
                TextField(
                    "Untitled", text: $title.typed.returnSubmits { focus.wrappedValue = .subtitle },
                    prompt: .placeholder("Untitled"), axis: .vertical
                )
                .font(.pkDisplay)
                .tracking(-0.4)
                .foregroundStyle(status.isClosed ? Color.textTertiary : Color.textPrimary)
                .lineLimit(1...4)
                .focused(focus, equals: .title)
                .submitLabel(.next)
                .disabled(page.scheduleLocked)
                .accessibilityLabel("Title")
            }

            TextField(
                "Add a subtitle", text: $subtitle.typed.returnSubmits { focus.wrappedValue = nil },
                prompt: .placeholder("Add a subtitle"), axis: .vertical
            )
            .font(.pkBody)
            .foregroundStyle(.textSecondary)
            .lineLimit(1...3)
            .focused(focus, equals: .subtitle)
            .submitLabel(.done)
            .accessibilityLabel("Subtitle")

            byline
                .padding(.top, 6)
        }
        .padding(.horizontal, 20)
        .padding(.top, 4)
        .padding(.bottom, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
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

    // MARK: - Byline

    /// Wraps rather than scrolls: a byline cut off at the edge hid its priority and every tag. At
    /// accessibility sizes it folds to its first chip and More, or it fills the screen before the
    /// document starts.
    @ViewBuilder
    private var byline: some View {
        let folds = typeSize.isAccessibilitySize && !isBylineOpen
        FlowLayout(spacing: 12, lineSpacing: 6) {
            folderChip
            if folds {
                Button {
                    isBylineOpen = true
                } label: {
                    Text("More").touchTargetLabel()
                }
                .touchTargetControl()
                .foregroundStyle(.textAction)
            } else {
                if let start = page.scheduledStart {
                    // The page on now changes as times pass.
                    TimelineView(.everyMinute) { context in dateChip(start, now: context.date) }
                    timeChip(start)
                    repeatChip
                    ReminderChip(
                        pageId: page.id, isAllDay: CalendarGeometry.isAllDay(start), reminders: $reminders)
                } else {
                    scheduleChip
                }
                if let priority = PagePriority(stored: page.priority) {
                    priorityChip(priority)
                }
                tagsChip
            }
        }
        .font(.pkUISm)
        .foregroundStyle(.textTertiary)
        .frame(minHeight: 28)
    }

    @ViewBuilder
    private var folderChip: some View {
        let folder = page.folderId.flatMap { id in store.folders.first { $0.id == id } }
        let label = HStack(spacing: 5) {
            if let folder, folder.isExternalCalendar {
                Image(systemName: "calendar.badge.clock")
            } else if let folder {
                FolderDot(Color(hex: folder.color) ?? .textDisabled, size: 7, beside: .caption)
            } else {
                Image(systemName: "tray")
            }
            Text(folder?.name ?? String(localized: "Inbox")).lineLimit(1)
        }
        .touchTargetLabel()
        if page.scheduleLocked {
            label.touchTargetControl()
        } else {
            Button {
                actions.sheet = .folder(facts)
            } label: {
                label
            }
            .touchTargetControl()
            .buttonStyle(.plain)
            .accessibilityLabel("Folder: \(folder?.name ?? String(localized: "Inbox"))")
        }
    }

    /// Only the day, since the time has a chip of its own, or a page on now by when it ends.
    private func dateChip(_ start: String, now: Date) -> some View {
        let end = page.scheduledEnd
        let tone = RowDateTone.chip(
            start: start, end: end, isClosed: status.isClosed, now: WallClockDay.instant(from: now))
        let isOnNow = tone == .now
        let date = ScheduleLabel(
            iso: String(start.prefix(10)), end: isOnNow ? end : end.map { String($0.prefix(10)) }, tone: tone,
            today: route.today, showsEnd: true)

        return Button {
            if page.scheduleLocked { return }
            actions.sheet = .schedule(facts)
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "calendar")
                date
            }
            .touchTargetLabel()
        }
        .touchTargetControl()
        .buttonStyle(.plain)
        .accessibilityLabel("When: \(date.spokenLabel)")
    }

    @ViewBuilder
    private func timeChip(_ start: String) -> some View {
        let time = ClockTime.chip(start: start, end: page.scheduledEnd)
        let label = HStack(spacing: 5) {
            Image(systemName: "clock")
            Text(time ?? String(localized: "Add time")).lineLimit(1)
        }
        .touchTargetLabel()

        if !page.scheduleLocked {
            Button {
                actions.sheet = .time(facts)
            } label: {
                label
            }
            .touchTargetControl()
            .buttonStyle(.plain)
            .accessibilityLabel(time.map { String(localized: "Time: \($0)") } ?? String(localized: "Add time"))
        } else if time != nil {
            label.touchTargetControl()
        }
    }

    @ViewBuilder
    private var repeatChip: some View {
        let label = HStack(spacing: 5) {
            Image(systemName: "repeat")
            if let repeatLabel {
                Text(page.scheduleLocked ? repeatLabel.full : repeatLabel.short).lineLimit(2)
            }
        }
        .touchTargetLabel()
        let spokenLabel = String(localized: "Repeat: \(repeatLabel?.full ?? String(localized: "Does not repeat"))")

        if !page.scheduleLocked {
            Button {
                actions.sheet = .repeatRule(facts)
            } label: {
                label
            }
            .touchTargetControl()
            .buttonStyle(.plain)
            .accessibilityLabel(spokenLabel)
        } else if repeatLabel != nil {
            label
                .touchTargetControl()
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(spokenLabel)
        }
    }

    private var scheduleChip: some View {
        Button {
            actions.sheet = .schedule(facts)
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "calendar")
                Text("Schedule")
            }
            .touchTargetLabel()
        }
        .touchTargetControl()
        .buttonStyle(.plain)
        .accessibilityLabel("Set schedule")
    }

    private func priorityChip(_ priority: PagePriority) -> some View {
        Menu {
            Picker(
                "Priority",
                selection: Binding(
                    get: { priority.stored },
                    set: { setPriority(PagePriority(stored: $0)?.value) })
            ) {
                PriorityChoices()
            }
            .pickerStyle(.inline)
        } label: {
            HStack(spacing: 4) {
                Text(priority.mark).fontWeight(.heavy)
                Text(priority.name)
            }
            .foregroundStyle(priority.textColor)
            .touchTargetLabel()
        }
        .touchTargetControl()
        .accessibilityLabel("Priority: \(priority.name)")
    }

    private var tagsChip: some View {
        Button {
            actions.sheet = .tags(facts)
        } label: {
            HStack(spacing: 4) {
                Image(systemName: "tag")

                if !page.tags.isEmpty {
                    Text(page.tags.map { "#\($0)" }.joined(separator: " "))
                        .foregroundStyle(.textTertiary)
                }
            }
            .touchTargetLabel()
        }
        .touchTargetControl()
        .buttonStyle(.plain)
        .accessibilityLabel(page.tags.isEmpty ? String(localized: "Add tags") : String(localized: "Tags: \(page.tags.joined(separator: ", "))"))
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

    private func setPriority(_ priority: Priority?) {
        Task { await store.setPriority(pageId: page.id, priority: priority) }
    }
}
