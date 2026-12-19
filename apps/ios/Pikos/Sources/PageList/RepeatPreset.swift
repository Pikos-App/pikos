import PikosCore
import SwiftUI

/// A repeat people pick by name, the desktop's presets, each named from the page's own day so
/// "every week" says which day.
struct RepeatPreset {
    let title: String
    /// Nil for "Does not repeat".
    let rule: Repeat?

    /// The shape alone, as the desktop compares: an end is kept across presets, not part of one.
    func matches(_ answer: PageRepeat) -> Bool {
        switch answer {
        case .never: return rule == nil
        case .fixed: return false
        case .editable(let value, _):
            guard let rule, !value.keepsPattern else { return false }
            return value.freq == rule.freq && value.interval == rule.interval
                && Set(value.weekdays) == Set(rule.weekdays) && value.monthWeek == rule.monthWeek
        }
    }

    static func all(from anchor: RepeatAnchor) -> [RepeatPreset] {
        func rule(_ freq: RepeatFreq, interval: UInt32 = 1, weekdays: [UInt32] = [], monthWeek: Int32? = nil)
            -> Repeat
        {
            Repeat(freq: freq, interval: interval, weekdays: weekdays, monthWeek: monthWeek, ends: .never)
        }
        return [
            RepeatPreset(title: String(localized: "Does not repeat"), rule: nil),
            RepeatPreset(title: String(localized: "Every day"), rule: rule(.daily)),
            RepeatPreset(title: String(localized: "Every weekday"), rule: rule(.weekly, weekdays: [0, 1, 2, 3, 4])),
            RepeatPreset(
                title: String(localized: "Every week on \(anchor.weekdayName)"),
                rule: rule(.weekly, weekdays: [anchor.weekday])),
            RepeatPreset(
                title: String(localized: "Every 2 weeks on \(anchor.weekdayName)"),
                rule: rule(.weekly, interval: 2, weekdays: [anchor.weekday])),
            RepeatPreset(
                title: String(localized: "Every month \(anchor.dayOfMonthLabel)"),
                rule: rule(.monthly)),
            RepeatPreset(
                title: String(localized: "Every month \(anchor.weekOfMonthLabel)"),
                rule: rule(.monthly, weekdays: [anchor.weekday], monthWeek: anchor.weekOfMonth)),
            RepeatPreset(
                title: String(localized: "Every year on \(anchor.date.formatted(.dateTime.month(.abbreviated).day()))"),
                rule: rule(.yearly)),
        ]
    }
}

/// What the presets are named from: the day a page's repeat starts on.
struct RepeatAnchor {
    let date: Date

    init(_ date: Date) { self.date = date }

    /// Monday-first, as the rule layer numbers weekdays.
    var weekday: UInt32 {
        UInt32((Calendar.current.component(.weekday, from: date) + 5) % 7)
    }

    var weekdayName: String { date.formatted(.dateTime.weekday(.wide)) }

    /// "on the 17th".
    var dayOfMonthLabel: String {
        String(localized: "on the \(Self.ordinal(Calendar.current.component(.day, from: date)))")
    }

    /// The desktop's reading of the start's week: a day in its month's last seven is "the last",
    /// since that late it almost always means month end, and a fifth week would skip most months.
    var weekOfMonth: Int32 {
        let calendar = Calendar.current
        let day = calendar.component(.day, from: date)
        let length = calendar.range(of: .day, in: .month, for: date)?.count ?? 31
        return day + 7 > length ? -1 : Int32((day + 6) / 7)
    }

    /// "on the 3rd Tuesday", "on the last Friday".
    var weekOfMonthLabel: String {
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
