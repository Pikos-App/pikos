import PikosCore

/// How a page's date is coloured: red, amber, teal for the page on now, or the grey every other date
/// takes. The rule of the desktop's `rowDateTone`.
///
/// Schedules are compared as the stored wall-clock strings, which sort in time order, so no zone or
/// clock change can move a page to another day. `now` is a wall clock too, `2026-09-14T15:04`, with or
/// without seconds.
public enum RowDateTone: Equatable, Sendable {
    case overdue
    case next
    case now
    case quiet

    /// A row's date is red from the day after the page starts, as the Overdue section groups it, so
    /// a time already past today stays grey. A page on now is teal, even one from an earlier day.
    public static func row(
        start: String, end: String?, isClosed: Bool, isNextDue: Bool, now: String
    ) -> RowDateTone {
        let isEarlierDay = start.prefix(10) < now.prefix(10)

        if isClosed { return .quiet }
        if isOnNow(start: start, end: end, now: now) { return .now }
        if isEarlierDay { return .overdue }

        return isNextDue ? .next : .quiet
    }

    /// An open page's own date is judged on its end, so a span still under way isn't red. It is
    /// never amber, since only a list can tell which page is next.
    public static func chip(start: String, end: String?, isClosed: Bool, now: String) -> RowDateTone {
        let lastDay = max(start, end ?? start).prefix(10)
        let isOverdue = lastDay < now.prefix(10)

        if isClosed { return .quiet }
        if isOnNow(start: start, end: end, now: now) { return .now }

        return isOverdue ? .overdue : .quiet
    }

    /// Whether a timed page's range holds `now`, from its start up to but not at its end. A page with
    /// no end, or an all-day one, has no range for now to sit in.
    static func isOnNow(start: String, end: String?, now: String) -> Bool {
        guard let end, start.contains("T"), end.contains("T") else { return false }

        let minute = now.prefix(Self.toTheMinute)
        return start.prefix(Self.toTheMinute) <= minute && minute < end.prefix(Self.toTheMinute)
    }

    /// The length of `2026-09-14T15:04`. A clock with seconds sorts after the same one without.
    private static let toTheMinute = 16

    /// The one page in a list whose date is amber: the earliest open timed page still ahead today,
    /// or, once none is left, the first open all-day page today in the list's order.
    public static func nextDueTodayId(in pages: [PageSummary], now: String) -> String? {
        let today = now.prefix(10)
        var firstAllDay: PageSummary?
        var nextTimed: (id: String, start: String)?

        for page in pages {
            guard let start = page.scheduledStart, !page.pageStatus.isClosed, start.hasPrefix(today) else { continue }

            let isAllDay = !start.contains("T")
            if isAllDay {
                firstAllDay = firstAllDay ?? page
                continue
            }

            let isAhead = start >= now && !isOnNow(start: start, end: page.scheduledEnd, now: now)
            let isSooner = nextTimed.map { start < $0.start } ?? true
            if isAhead && isSooner { nextTimed = (page.id, start) }
        }

        return nextTimed?.id ?? firstAllDay?.id
    }
}
