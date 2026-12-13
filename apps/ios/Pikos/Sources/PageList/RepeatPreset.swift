import PikosCore
import PikosSupport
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
                title: String(localized: "Every year on \(anchor.dayOfYearLabel)"),
                rule: rule(.yearly)),
        ]
    }
}
