import PikosCore
import PikosSupport
import SwiftUI

/// How often a page repeats: the desktop's presets by name, Custom for the rest, and when it
/// stops. A rule that says more than these controls hold, such as "every 15 March", keeps that
/// part while its interval or end changes, and a new frequency replaces it, as on the desktop.
/// The workspace decides what is editable through `PageRepeat`; this screen only draws the answer.
struct RepeatSheet: View {
    private enum Target {
        case page(PageFacts)
        /// A page not stored yet: the rule it has so far, and where a change to it is handed back,
        /// nil for one that stops repeating.
        case unsaved(rrule: String?, onChange: (Repeat?) -> Void)
    }

    private let target: Target

    @Environment(WorkspaceStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    /// The day the series starts on, which the rule is written from and the presets are named from.
    /// A later date on the calendar carries its own day instead, so it's read again on opening.
    @State private var start: String?
    @State private var current: PageRepeat?
    @State private var freq: RepeatFreq = .weekly
    @State private var interval = 1
    @State private var weekdays: Set<UInt32> = []
    @State private var monthlyByWeekday = false
    @State private var ends: RepeatEnds = .never
    @State private var repeats = false
    @State private var isCustom = false
    @State private var isSaving = false
    @State private var isUnread = false
    /// The rule's own pattern when it says more than these controls hold, and the frequency it
    /// belongs to.
    @State private var kept: (freq: RepeatFreq, label: String)?
    /// An end being nudged, saved once the stepper or picker has been still for a moment.
    @State private var pendingEndsSave: Task<Void, Never>?

    init(page: PageFacts) {
        target = .page(page)
        _start = State(initialValue: page.scheduledStart)
    }

    init(unsaved rrule: String?, start: String, onChange: @escaping (Repeat?) -> Void) {
        target = .unsaved(rrule: rrule, onChange: onChange)
        _start = State(initialValue: start)
    }

    var body: some View {
        NavigationStack {
            form
                .navigationTitle("Repeat")
                .navigationBarTitleDisplayMode(.inline)
                .disabled(isSaving)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { dismiss() }
                            .keyboardShortcut(.cancelAction)
                    }
                }
                .task { await load() }
        }
        .onDisappear {
            guard isEditable, repeats, start != nil else { return }
            if isCustom {
                saveCustom()
            } else if let pending = pendingEndsSave {
                pending.cancel()
                saveEnds()
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    @ViewBuilder
    private var form: some View {
        if isUnread {
            UnreadState(String(localized: "Couldn’t load this repeat")) { await load() }
                .background(.surfaceTertiary)
        } else {
            Form {
                Group {
                    switch current {
                    case .none:
                        // Still reading: drawing defaults and rearranging a beat later reads as the app changing
                        // its mind.
                        ProgressView().appearsLate().frame(maxWidth: .infinity)

                    case .fixed(let label):
                        Section {
                            Text(label)
                        } header: {
                            Text("Repeats").sectionLabelStyle()
                        } footer: {
                            Text(
                                "This repeat is more detailed than Pikos can edit on iPhone. It still works, and Pikos for Mac can change it."
                            )
                        }

                    case .never, .editable:
                        editor
                    }
                }
                .pikosFormRows()
            }
            .pikosFormStyle()
        }
    }

    @ViewBuilder
    private var editor: some View {
        Section {
            ForEach(presets, id: \.title) { preset in
                Button {
                    Task { await choose(preset) }
                } label: {
                    HStack {
                        Text(preset.title)
                            .foregroundStyle(preset.rule != nil && start == nil ? .textDisabled : .textPrimary)
                        Spacer()
                        if !isCustom && current.map(preset.matches) == true {
                            Image(systemName: "checkmark").foregroundStyle(.textAction)
                        }
                    }
                }
                .disabled(preset.rule != nil && start == nil)
            }
            Button {
                isCustom = true
                repeats = true
            } label: {
                HStack {
                    Text("Custom…").foregroundStyle(start == nil ? .textDisabled : .textPrimary)
                    Spacer()
                    if isCustom {
                        Image(systemName: "checkmark").foregroundStyle(.textAction)
                    }
                }
            }
            .disabled(start == nil)
        } header: {
            if start == nil {
                // Every occurrence is derived from the page's date, so there is nothing to repeat
                // from until it has one.
                Text("Give the page a date first. A repeat needs somewhere to start.")
                    .font(.pkUISm)
                    .foregroundStyle(.textSecondary)
                    .textCase(nil)
            }
        }

        if isCustom && repeats {
            Section {
                Picker("Every", selection: $freq) {
                    ForEach(Self.frequencies, id: \.value) { option in
                        Text(interval == 1 ? option.singular : option.plural).tag(option.value)
                    }
                }
                Stepper(
                    intervalLabel, value: $interval, in: 1...99)
                if let keptLabel {
                    LabeledContent("Pattern", value: keptLabel)
                } else if freq == .monthly {
                    Picker("On", selection: $monthlyByWeekday) {
                        Text(anchor.dayOfMonthLabel).tag(false)
                        Text(anchor.weekOfMonthLabel).tag(true)
                    }
                }
            } footer: {
                if keptLabel != nil {
                    Text("Choosing another frequency replaces this pattern.")
                }
            }

            if freq == .weekly && keptLabel == nil {
                Section {
                    ForEach(Self.weekdayNames, id: \.number) { day in
                        Button {
                            toggle(day.number)
                        } label: {
                            HStack {
                                Text(day.name).foregroundStyle(.textPrimary)
                                Spacer()
                                if weekdays.contains(day.number) {
                                    Image(systemName: "checkmark")
                                        .foregroundStyle(Color.textAction)
                                }
                            }
                        }
                    }
                } header: {
                    Text("On these days").sectionLabelStyle()
                } footer: {
                    Text(
                        weekdays.isEmpty
                            ? "None chosen, so it repeats on whichever day the page is on."
                            : "")
                }
            }
        }

        if repeats {
            endsSection
        }
    }

    /// Kept across preset taps, as the desktop keeps it: changing how often something repeats is
    /// not a decision about when it stops.
    private var endsSection: some View {
        Section {
            Picker("Ends", selection: endKind) {
                Text("Never").tag(EndKind.never)
                Text("On a day").tag(EndKind.onDay)
                Text("After").tag(EndKind.afterCount)
            }
            switch ends {
            case .never:
                EmptyView()
            case .onDay:
                DatePicker("Last day", selection: endDay, in: anchor.date..., displayedComponents: .date)
                    .datePickerTint(showing: endDay.wrappedValue)
            case .afterCount(let count):
                Stepper(
                    count == 1 ? String(localized: "Once") : String(localized: "\(count) times"),
                    value: endCount, in: 1...999)
            }
        }
    }

    private enum EndKind: Hashable { case never, onDay, afterCount }

    private var endKind: Binding<EndKind> {
        Binding(
            get: {
                switch ends {
                case .never: return .never
                case .onDay: return .onDay
                case .afterCount: return .afterCount
                }
            },
            set: { kind in
                switch kind {
                case .never: setEnds(.never)
                case .onDay:
                    let calendar = Calendar.current.withGregorianMonths
                    let monthOut = calendar.date(byAdding: .month, value: 1, to: anchor.date) ?? anchor.date
                    setEnds(.onDay(day: DayLabel.today(now: monthOut)))
                case .afterCount: setEnds(.afterCount(count: 10))
                }
            })
    }

    private var endDay: Binding<Date> {
        Binding(
            get: {
                if case .onDay(let day) = ends, let date = DayLabel.date(from: day) { return date }
                return anchor.date
            },
            set: { setEnds(.onDay(day: DayLabel.today(now: $0))) })
    }

    private var endCount: Binding<Int> {
        Binding(
            get: {
                if case .afterCount(let count) = ends { return Int(count) }
                return 1
            },
            set: { setEnds(.afterCount(count: UInt32($0))) })
    }

    /// Applied as chosen. A custom rule carries it when the sheet closes; a preset's is saved here.
    private func setEnds(_ value: RepeatEnds) {
        guard value != ends else { return }
        ends = value
        guard !isCustom else { return }
        pendingEndsSave?.cancel()
        pendingEndsSave = Task {
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            pendingEndsSave = nil
            saveEnds()
        }
    }

    private func saveEnds() {
        guard case .editable(let value, let label) = current else { return }
        var rule = value
        rule.ends = ends
        guard rule != value else { return }
        current = .editable(repeat: rule, label: label)
        Task { await write(rule) }
    }

    private var isEditable: Bool {
        switch current {
        case .fixed, .none: return false
        case .never, .editable: return true
        }
    }

    /// Shown while the frequency is still the one the pattern belongs to.
    private var keptLabel: String? {
        guard let kept, kept.freq == freq else { return nil }
        return kept.label
    }

    private var intervalLabel: String {
        guard let unit = Self.frequencies.first(where: { $0.value == freq }) else { return "" }
        return interval == 1
            ? "Every \(unit.singular)" : "Every \(interval) \(unit.plural)"
    }

    private static let frequencies:
        [(value: RepeatFreq, singular: String, plural: String)] = [
            (.daily, "day", "days"),
            (.weekly, "week", "weeks"),
            (.monthly, "month", "months"),
            (.yearly, "year", "years"),
        ]

    /// 0 is Monday through 6 is Sunday, which is what the rule layer stores.
    ///
    /// Listed Monday-first regardless of the reader's week-start preference:
    /// this is a set, not a calendar, and renumbering it to match a Sunday-first
    /// region would put the app one off from the numbers it sends.
    private static let weekdayNames: [(number: UInt32, name: String)] = [
        (0, "Monday"), (1, "Tuesday"), (2, "Wednesday"), (3, "Thursday"),
        (4, "Friday"), (5, "Saturday"), (6, "Sunday"),
    ]

    private func toggle(_ day: UInt32) {
        if weekdays.contains(day) {
            weekdays.remove(day)
        } else {
            weekdays.insert(day)
        }
    }

    private func load() async {
        let answer = await read()
        isUnread = answer == nil
        guard let answer else { return }

        current = answer
        if case .editable(let value, let label) = answer {
            repeats = true
            freq = value.freq
            interval = Int(value.interval)
            weekdays = value.monthWeek == nil ? Set(value.weekdays) : []
            monthlyByWeekday = value.monthWeek != nil
            ends = value.ends
            kept = value.keepsPattern ? (value.freq, label) : nil
            isCustom = !presets.contains { $0.matches(answer) }
        }
    }

    /// Nil when the page's repeat couldn't be read, which the store has said why.
    private func read() async -> PageRepeat? {
        switch target {
        case .page(let page):
            if let head = await store.page(id: page.id) { start = head.scheduledStart }
            return await store.pageRepeat(for: page.id)
        case .unsaved(let rrule, _):
            return rrule.map { readRepeat(rrule: $0) } ?? .never
        }
    }

    @discardableResult
    private func write(_ rule: Repeat?) async -> Bool {
        switch target {
        case .page(let page):
            guard let rule else { return await store.removeRepeat(pageId: page.id) }
            return await store.setRepeat(pageId: page.id, to: rule)
        case .unsaved(_, let onChange):
            onChange(rule)
            return true
        }
    }

    private var anchor: RepeatAnchor {
        RepeatAnchor(start.flatMap { StorageTimestamp.wallClock($0) } ?? Date())
    }

    private var presets: [RepeatPreset] { RepeatPreset.all(from: anchor) }

    private func choose(_ preset: RepeatPreset) async {
        isCustom = false
        if let current, preset.matches(current) {
            dismiss()
            return
        }
        isSaving = true
        defer { isSaving = false }
        var rule = preset.rule
        rule?.ends = ends
        if await write(rule) { dismiss() }
    }

    /// A custom rule is kept when the sheet closes, however it closes.
    private func saveCustom() {
        let anchor = anchor
        let keepsPattern = keptLabel != nil
        let onWeekday = freq == .monthly && monthlyByWeekday && !keepsPattern
        let rule = Repeat(
            freq: freq,
            interval: UInt32(interval),
            // Sorted so the same choice always produces the same rule string: a set has no order.
            weekdays: keepsPattern ? [] : (freq == .weekly ? weekdays.sorted() : (onWeekday ? [anchor.weekday] : [])),
            monthWeek: onWeekday ? anchor.weekOfMonth : nil,
            ends: ends,
            keepsPattern: keepsPattern)
        if case .editable(let value, _) = current, value == rule { return }
        Task { await write(rule) }
    }
}
