import PikosCore

/// How a page's date is coloured: red, amber, or the grey every other date takes. The rule of the
/// desktop's `rowDateTone`.
///
/// Schedules are compared as the stored wall-clock strings, which sort in time order, so no zone or
/// clock change can move a page to another day.
public enum RowDateTone: Equatable, Sendable {
    case overdue
    case next
    case quiet

    /// A row's date is red from the day after the page starts, as the Overdue section groups it, so
    /// a time already past today stays grey.
    public static func row(start: String, isClosed: Bool, isNextDue: Bool, today: String) -> RowDateTone {
        let isEarlierDay = start.prefix(10) < today

        if isClosed { return .quiet }
        if isEarlierDay { return .overdue }

        return isNextDue ? .next : .quiet
    }

    /// An open page's own date is judged on its end, so a span still under way isn't red. It is
    /// never amber, since only a list can tell which page is next.
    public static func chip(start: String, end: String?, isClosed: Bool, today: String) -> RowDateTone {
        let lastDay = max(start, end ?? start).prefix(10)
        let isOverdue = !isClosed && lastDay < today

        return isOverdue ? .overdue : .quiet
    }

    /// The one page in a list whose date is amber: the earliest open timed page still ahead today,
    /// or, once none is left, the first open all-day page today in the list's order.
    ///
    /// `now` is a wall clock, `2026-09-14T15:04`, with or without seconds.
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

            let isSooner = start >= now && nextTimed.map { start < $0.start } ?? true
            if isSooner { nextTimed = (page.id, start) }
        }

        return nextTimed?.id ?? firstAllDay?.id
    }
}
