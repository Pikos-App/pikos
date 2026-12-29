import PikosCore
import PikosSupport
import SwiftUI

/// Put a page on a date, move it, or take the date away: the When sheet. A page keeps its time of
/// day here; `PageTimeSheet` changes that.
///
/// Reached from When > Pick a date, for dates the one-tap days don't cover. A typed line reads
/// a date with quick add's parser, and a time typed with it is taken too. Nothing asks to be
/// confirmed: tapping a day saves and closes, and the last day and typed date save when the sheet
/// closes, however it closes. A date is easy to change back, and the notice carries Undo.
///
/// No date on a repeating page ends its repeat too. A calendar's page never reaches
/// here, and the workspace refuses it anyway, because a list row can be a second old when a sheet
/// opens.
struct SchedulePageSheet: View {
    enum Target {
        case page(PageFacts)
        /// Select mode's pages: one day for all of them, each keeping its own time.
        case pages([PageSummary])
        /// A page not stored yet, whose new schedule is handed back as the sheet closes.
        case unsaved(PageSchedule?, onChange: (PageSchedule?) -> Void)
    }

    let target: Target
    var onDone: () -> Void = {}

    @Environment(WorkspaceStore.self) private var store
    @Environment(SettingsStore.self) private var settings
    @Environment(\.dismiss) private var dismiss

    /// As the workspace stores them. A nil start is no date.
    @State private var start: String?
    @State private var end: String?
    @State private var typed = ""
    /// Set once the choice has been written, so closing does not write it a second time.
    @State private var isSaved = false

    init(page: PageFacts) {
        target = .page(page)
        _start = State(initialValue: page.scheduledStart)
        _end = State(initialValue: page.scheduledEnd)
    }

    init(pages: [PageSummary], onDone: @escaping () -> Void) {
        target = .pages(pages)
        self.onDone = onDone
        _start = State(initialValue: DayLabel.today())
    }

    init(unsaved schedule: PageSchedule?, onChange: @escaping (PageSchedule?) -> Void) {
        target = .unsaved(schedule, onChange: onChange)
        _start = State(initialValue: schedule?.start)
        _end = State(initialValue: schedule?.end)
    }

    private var isBatch: Bool {
        if case .pages = target { return true }
        return false
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    typedLine
                    dayPills
                    DatePicker(
                        "Day",
                        selection: Binding(
                            get: { shownDay }, set: { choose(day: WallClockDay.string(from: $0)) }),
                        displayedComponents: .date
                    )
                    .datePickerStyle(.graphical)
                    .datePickerTint(showing: shownDay)
                    .environment(\.calendar, settings.calendar)
                    if !isBatch, let start {
                        lastDayControls(start: start)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
            }
            .background(.surfaceElevated)
            .navigationTitle(isBatch ? "When, for \(pageCount) pages" : "When")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .keyboardShortcut(.cancelAction)
                }
            }
        }
        .onDisappear {
            guard !isSaved, hasChanged else { return }
            isSaved = true
            let choice = (start, end)
            Task { await save(start: choice.0, end: choice.1) }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(.surfaceElevated)
    }

    private var pageCount: Int {
        if case .pages(let pages) = target { return pages.count }
        return 1
    }

    private var shownDay: Date {
        start.flatMap { DayLabel.date(from: String($0.prefix(10))) } ?? Date()
    }

    // MARK: - Typing a date

    private var typedLine: some View {
        VStack(alignment: .leading, spacing: 6) {
            TypedLineField(
                label: "Type a date",
                prompt: isBatch ? "Type a day, like friday" : "Type a date, like fri 3pm", text: $typed
            )
            .onSubmit {
                guard isUnderstood else { return }
                saveAndClose()
            }
            .onChange(of: typed) { previous, text in readTyped(text, after: previous) }
            if isUnderstood, let start {
                Label(DayLabel.readBack(start), systemImage: "checkmark")
                    .font(.pkUISm)
                    .foregroundStyle(.textAction)
                    .accessibilityLabel(Self.spoken(start))
            } else if !typed.trimmingCharacters(in: .whitespaces).isEmpty {
                Text("No date in that yet")
                    .font(.pkUISm)
                    .foregroundStyle(.textTertiary)
            }
        }
    }

    /// Whether the typed line reads as a date, said back so a misread is caught before it is kept.
    @State private var isUnderstood = false
    /// Nil once a control under the line has set the dates, which typing must not then undo.
    @State private var beforeTyping: (start: String?, end: String?)?

    /// Quick add's parser on the typed line, keeping only the date it finds. A day typed without a
    /// time leaves the page's time as it is. Each keystroke is read against the dates from before the
    /// typing, so words that stop being a date leave none behind.
    private func readTyped(_ text: String, after previous: String) {
        if previous.isEmpty { beforeTyping = (start, end) }
        isUnderstood = false
        guard let beforeTyping else { return }

        start = beforeTyping.start
        end = beforeTyping.end
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
            let parsed = parseQuickAdd(input: trimmed, reference: WorkspaceStore.wallClock(Date())),
            let read = Self.schedule(of: parsed), let day = CalendarGeometry.day(of: read.start)
        else { return }

        move(to: day)
        if !isBatch, let minute = CalendarGeometry.minutesIntoDay(read.start) {
            let placed = TimeOfDayEdit.placed(at: minute, start: start ?? day, end: end)
            start = placed.start
            end = read.end ?? placed.end
        }
        isUnderstood = true
    }

    private func stopTyping() {
        beforeTyping = nil
        typed = ""
    }

    private static func schedule(of result: QuickAddResult) -> (start: String, end: String?)? {
        let input: QuickAddInput?
        switch result {
        case .single(let single), .recurring(let single, _): input = single
        case .finite(let inputs): input = inputs.first
        }
        guard let input, let start = input.scheduledStart else { return nil }

        return (start, input.scheduledEnd)
    }

    // MARK: - Days

    private var dayPills: some View {
        FlowLayout(spacing: 8, lineSpacing: 8) {
            ForEach(WhenChoice.allCases) { choice in
                Button {
                    choose(day: choice.day())
                } label: {
                    Pill(
                        title: choice.label, systemImage: choice.systemImage,
                        isOn: start?.prefix(10) == choice.day()[...])
                }
                .buttonStyle(.plain)
            }
            Button {
                start = nil
                end = nil
                saveAndClose()
            } label: {
                Pill(title: String(localized: "No date"), systemImage: "calendar.badge.minus", isOn: start == nil)
            }
            .buttonStyle(.plain)
        }
    }

    private func choose(day: String) {
        move(to: day)
        saveAndClose()
    }

    private func move(to day: String) {
        let moved = ScheduleShift.move(start: start, end: end, toDay: day)
        start = moved.start
        end = moved.end
    }

    @ViewBuilder
    private func lastDayControls(start: String) -> some View {
        let firstDay = String(start.prefix(10))
        let lastDay = end.map { String($0.prefix(10)) } ?? firstDay
        let endsLater = lastDay > firstDay
        let dayAfter = DayLabel.date(from: firstDay)
            .flatMap { Calendar.current.date(byAdding: .day, value: 1, to: $0) } ?? shownDay

        VStack(spacing: 12) {
            Toggle(
                "Ends on a later day",
                isOn: Binding(
                    get: { endsLater },
                    set: { setLastDay($0 ? WallClockDay.string(from: dayAfter) : firstDay) })
            )
            .tint(.interactiveFill)
            if endsLater {
                DatePicker(
                    "Ends",
                    selection: Binding(
                        get: { DayLabel.date(from: lastDay) ?? dayAfter },
                        set: { setLastDay(WallClockDay.string(from: $0)) }),
                    in: dayAfter..., displayedComponents: .date)
                    .datePickerTint(showing: DayLabel.date(from: lastDay) ?? dayAfter)
                if CalendarGeometry.isAllDay(start) {
                    // Worth saying: a reader who means "the 1st to the 7th" and gets six days would
                    // assume a bug rather than a convention.
                    Text("The end day is included, so 1 to 8 July is eight days.")
                        .font(.pkUISm)
                        .foregroundStyle(.textTertiary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .font(.pkBody)
    }

    private func setLastDay(_ day: String) {
        guard let start else { return }

        stopTyping()
        end = ScheduleShift.ending(start: start, end: end, onDay: day)
    }

    // MARK: - Saving

    /// Read before dismissing: the sheet's state is not there to read once it has gone. One page
    /// is saved as the sheet disappears instead, since a repeating page's move asks This date or
    /// All dates from the root, which can't present while this sheet is still up.
    private func saveAndClose() {
        if !isBatch {
            dismiss()
            return
        }

        isSaved = true
        let choice = (start, end)
        dismiss()
        Task { await save(start: choice.0, end: choice.1) }
    }

    private var hasChanged: Bool {
        switch target {
        case .page(let page): return start != page.scheduledStart || end != page.scheduledEnd
        case .unsaved(let schedule, _): return start != schedule?.start || end != schedule?.end
        case .pages: return false
        }
    }

    private func save(start: String?, end: String?) async {
        switch target {
        case .pages(let pages):
            await store.schedulePages(pages, to: start.map { String($0.prefix(10)) })
        case .page(let page):
            if let start {
                await store.move(page, to: start, end: end)
            } else if page.scheduledStart != nil {
                await store.clearDate(page)
            }
        case .unsaved(_, let onChange):
            onChange(start.map { PageSchedule(start: $0, end: end) })
        }
        onDone()
    }

    /// "Tomorrow" or "Fri, Sep 18, 3:00pm", for VoiceOver.
    static func spoken(_ iso: String) -> String {
        let day = DayLabel.relative(String(iso.prefix(10)), today: DayLabel.today())
        guard let time = ClockTime.string(of: iso) else { return day }
        return "\(day), \(time)"
    }
}
