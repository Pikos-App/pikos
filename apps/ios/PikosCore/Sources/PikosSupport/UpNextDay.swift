import PikosCore

/// What a week of calendar entries leaves of today, for the strip under the list.
public struct UpNextDay {
    /// Every timed entry touching today, done ones too.
    public let timed: [CalendarEntry]
    /// Open timed entries that haven't ended, the earliest first.
    public let remaining: [CalendarEntry]
    /// The minute of today the first remaining entry starts, 0 for one that began before today.
    public let firstStart: Int?
    /// Open entries today with no time.
    public let openAllDayCount: Int
    public let hasAnything: Bool
    /// The first open entry on a later day.
    public let next: CalendarEntry?

    /// How long an entry with no end stays up next after its start.
    private static let minutesWithoutAnEnd = 15

    public init(entries: [CalendarEntry], today: String, nowMinute: Int) {
        var spans: [(entry: CalendarEntry, start: Int, end: Int)] = []
        for entry in entries where !CalendarGeometry.isAllDay(entry.scheduledStart) {
            guard
                let span = CalendarGeometry.minuteSpan(
                    start: entry.scheduledStart, end: entry.scheduledEnd, on: today)
            else { continue }

            let end = entry.scheduledEnd == nil ? span.start + Self.minutesWithoutAnEnd : span.end
            spans.append((entry, span.start, end))
        }

        let left = spans.filter { !$0.entry.pageStatus.isClosed && $0.end > nowMinute }.sorted { $0.start < $1.start }
        let allDay = entries.filter { entry in
            let start = entry.scheduledStart.prefix(10)
            let end = entry.scheduledEnd?.prefix(10) ?? start
            return CalendarGeometry.isAllDay(entry.scheduledStart) && start <= today && today <= max(start, end)
        }

        timed = spans.map(\.entry)
        remaining = left.map(\.entry)
        firstStart = left.first?.start
        openAllDayCount = allDay.filter { !$0.pageStatus.isClosed }.count
        hasAnything = !spans.isEmpty || !allDay.isEmpty
        next = entries
            .filter { $0.scheduledStart.prefix(10) > today && !$0.pageStatus.isClosed }
            .min { $0.scheduledStart < $1.scheduledStart }
    }
}
