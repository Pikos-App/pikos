import Foundation

/// How many days the calendar shows at once, and which days those are.
public enum CalendarSpan: String, CaseIterable, Identifiable, Hashable, Sendable {
    case day
    case threeDays
    case week
    case month

    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .day: return String(localized: "One day")
        case .threeDays: return String(localized: "Three days")
        case .week: return String(localized: "Week")
        case .month: return String(localized: "Month")
        }
    }

    /// The day columns side by side, a month's being its weekdays.
    public var columns: Int {
        switch self {
        case .day: return 1
        case .threeDays: return 3
        case .week, .month: return 7
        }
    }

    /// The days to show. A week starts on the user's first weekday; shorter spans start on the
    /// anchor, so three days from Thursday means Thursday onwards. A month is padded to whole weeks.
    public func days(anchoredOn anchor: Date, calendar: Calendar = .current) -> [Date] {
        let start: Date
        let count: Int
        switch self {
        case .month:
            return MonthLayout.days(around: anchor, calendar: calendar)
        case .week:
            start =
                calendar.dateInterval(of: .weekOfYear, for: anchor)?.start
                ?? calendar.startOfDay(for: anchor)
            count = 7
        case .threeDays:
            start = calendar.startOfDay(for: anchor)
            count = 3
        case .day:
            start = calendar.startOfDay(for: anchor)
            count = 1
        }
        return (0..<count).compactMap {
            calendar.date(byAdding: .day, value: $0, to: start)
        }
    }

    /// The days the span is about: a month without the neighbouring months' days that pad its grid.
    public func ownDays(anchoredOn anchor: Date, calendar: Calendar) -> [Date] {
        let shown = days(anchoredOn: anchor, calendar: calendar)
        guard self == .month else { return shown }

        return shown.filter { calendar.isDate($0, equalTo: anchor, toGranularity: .month) }
    }

    /// The day a page added from the bar lands on: in 3 Days, today while it's one of the columns,
    /// as on the Mac, rather than the first column. Week and Month keep the anchor because their
    /// days depend on the reader's week start, which the bar's add doesn't have.
    public func addingDay(anchoredOn anchor: Date, today: Date = Date(), calendar: Calendar = .current) -> Date {
        guard self == .threeDays else { return anchor }

        let showsToday = days(anchoredOn: anchor, calendar: calendar).contains {
            calendar.isDate($0, inSameDayAs: today)
        }

        return showsToday ? today : anchor
    }

    /// Move the anchor one span forwards or backwards. One day moves a week and keeps the weekday:
    /// the week strip above it already goes to any day of the week on screen.
    public func step(_ anchor: Date, by spans: Int, calendar: Calendar = .current) -> Date {
        let (component, size): (Calendar.Component, Int) =
            switch self {
            case .threeDays: (.day, 3)
            case .day, .week: (.day, 7)
            case .month: (.month, 1)
            }
        return calendar.date(byAdding: component, value: spans * size, to: anchor) ?? anchor
    }

    /// Where a pinch goes from here: one step to fewer days as the fingers spread, one to more as they
    /// close. Nil past either end of `offered`, which runs from the fewest days to the most.
    public func pinched(in offered: [CalendarSpan], toFewerDays: Bool) -> CalendarSpan? {
        guard let index = offered.firstIndex(of: self) else { return nil }

        let next = index + (toFewerDays ? -1 : 1)
        return offered.indices.contains(next) ? offered[next] : nil
    }

    /// The anchor that puts `day` under a finger resting `fraction` of the way across the day columns.
    /// Only three days can start on any day; the others show `day` wherever they already have it.
    public func anchor(placing day: Date, at fraction: Double, calendar: Calendar) -> Date {
        guard self == .threeDays else { return day }

        let column = min(max(0, Int(fraction * 3)), 2)
        return calendar.date(byAdding: .day, value: -column, to: day) ?? day
    }
}
