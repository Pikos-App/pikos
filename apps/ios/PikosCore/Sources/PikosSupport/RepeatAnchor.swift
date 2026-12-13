import Foundation

/// What the repeat presets are named from: the day a page's repeat starts on.
public struct RepeatAnchor {
    public let date: Date
    private let calendar: Calendar

    public init(_ date: Date, calendar: Calendar = .current) {
        self.date = date
        self.calendar = calendar.withGregorianMonths
    }

    /// Monday-first, as the rule layer numbers weekdays.
    public var weekday: UInt32 {
        UInt32((calendar.component(.weekday, from: date) + 5) % 7)
    }

    public var weekdayName: String { date.formatted(.gregorianDay(in: calendar).weekday(.wide)) }

    /// "Dec 17".
    public var dayOfYearLabel: String {
        date.formatted(.gregorianDay(in: calendar).month(.abbreviated).day())
    }

    /// "on the 17th".
    public var dayOfMonthLabel: String {
        String(localized: "on the \(Self.ordinal(calendar.component(.day, from: date)))")
    }

    /// The desktop's reading of the start's week: a day in its month's last seven is "the last",
    /// since that late it almost always means month end, and a fifth week would skip most months.
    public var weekOfMonth: Int32 {
        let day = calendar.component(.day, from: date)
        let length = calendar.range(of: .day, in: .month, for: date)?.count ?? 31
        return day + 7 > length ? -1 : Int32((day + 6) / 7)
    }

    /// "on the 3rd Tuesday", "on the last Friday".
    public var weekOfMonthLabel: String {
        let week = weekOfMonth
        let position = week == -1 ? String(localized: "last") : Self.ordinal(Int(week))
        return String(localized: "on the \(position) \(weekdayName)")
    }

    private static func ordinal(_ number: Int) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .ordinal
        return formatter.string(from: NSNumber(value: number)) ?? "\(number)"
    }
}
