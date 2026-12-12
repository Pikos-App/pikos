import PikosCore
import PikosSupport
import SwiftUI

/// Pick a new date and time for one date of a series, the head's own included. Closing asks
/// whether that date moves alone or the whole series does.
///
/// Narrower than `SchedulePageSheet`: there is no "no date", since an occurrence is a date
/// (Delete this date is for dropping one), and no all-day or timed choice, since the occurrence inherits
/// its shape from the rule and the reconciler matches occurrences by that value.
struct MoveOccurrenceSheet: View {
    let entry: CalendarEntry

    @Environment(WorkspaceStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var start: Date
    @State private var hasEnd: Bool
    @State private var end: Date

    private let isAllDay: Bool

    init(entry: CalendarEntry) {
        self.entry = entry
        let allDay = !entry.scheduledStart.contains("T")
        isAllDay = allDay

        let existing = StorageTimestamp.wallClock(entry.scheduledStart) ?? Date()
        _start = State(initialValue: existing)
        let existingEnd = entry.scheduledEnd.flatMap { StorageTimestamp.wallClock($0) }
        _hasEnd = State(initialValue: existingEnd != nil)
        _end = State(initialValue: existingEnd ?? existing.addingTimeInterval(3600))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    FlowLayout {
                        ForEach(WhenChoice.allCases) { choice in
                            Button {
                                moveDay(to: choice)
                            } label: {
                                Pill(
                                    title: choice.label, systemImage: choice.systemImage,
                                    isOn: WallClockDay.string(from: start) == choice.day())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    DatePicker(
                        "Day",
                        selection: Binding(get: { start }, set: { setDay($0) }),
                        displayedComponents: .date
                    )
                        .datePickerStyle(.graphical)
                    if !isAllDay {
                        DatePicker("Starts at", selection: Binding(get: { start }, set: { moveStart(to: $0) }), displayedComponents: .hourAndMinute)
                        DurationPills(start: start, hasEnd: $hasEnd, end: $end)
                    }
                    if hasEnd {
                        DatePicker(
                            "Ends", selection: $end, in: start...,
                            displayedComponents: isAllDay ? [.date] : [.date, .hourAndMinute])
                    }
                    Text(footnote)
                        .font(.pkUISm)
                        .foregroundStyle(.textTertiary)
                }
                .font(.pkBody)
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
            }
            .background(.surfaceElevated)
            .navigationTitle("Move")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .keyboardShortcut(.cancelAction)
                }
            }
        }
        // Written once the sheet has gone, however it closed: the move asks This Date or All Dates
        // from the root, which can't present while this sheet is still up.
        .onDisappear {
            let target = moveTarget
            let isChanged = target.start != entry.scheduledStart || target.end != entry.scheduledEnd
            guard isChanged else { return }
            Task { await store.move(PageFacts(entry), to: target.start, end: target.end) }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(.surfaceElevated)
    }

    private func moveDay(to choice: WhenChoice) {
        guard let day = DayLabel.date(from: choice.day()) else { return }
        setDay(day)
    }

    /// Move to a day, keeping the time already chosen, and close: the day was the choice.
    private func setDay(_ day: Date) {
        let calendar = Calendar.current
        let time = calendar.dateComponents([.hour, .minute], from: start)
        moveStart(to: calendar.date(bySettingHour: time.hour ?? 9, minute: time.minute ?? 0, second: 0, of: day) ?? day)
        dismiss()
    }

    /// Said before the move: a native date moved alone leaves the series and becomes its own page,
    /// an imported one stays a member pinned to its new time, and expecting the wrong one reads as
    /// a fault.
    private var footnote: String {
        entry.isSyncedOrigin
            ? "The rest of the series stays where it is."
            : "This Date makes this one a page of its own and leaves the rest where it is. All Dates moves the whole series."
    }

    /// The end follows the start by the gap already chosen, so a one-hour meeting moved to Thursday
    /// stays one hour long.
    private func moveStart(to new: Date) {
        if hasEnd { end = end.addingTimeInterval(new.timeIntervalSince(start)) }
        start = new
    }

    private var moveTarget: (start: String, end: String?) {
        (
            isAllDay ? WallClockDay.string(from: start) : WallClockDay.instant(from: start),
            hasEnd ? (isAllDay ? WallClockDay.string(from: end) : WallClockDay.instant(from: end)) : nil
        )
    }
}
