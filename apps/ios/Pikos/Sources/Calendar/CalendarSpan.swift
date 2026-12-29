import Foundation
import PikosSupport

extension CalendarSpan {
    /// The hours' gutter and seven columns wide enough for a checkbox and a word.
    static let readableWeekWidth: CGFloat = 556

    /// One day on a phone, where three columns leave a title a few characters wide. In the split, a
    /// week where its columns are readable and three days where they aren't.
    static func `default`(in layout: ShellLayout, fitsWeek: Bool) -> CalendarSpan {
        guard layout == .split else { return .day }

        return fitsWeek ? .week : .threeDays
    }

    /// The reader's choice where this layout offers it, and the layout's default otherwise.
    static func shown(_ chosen: CalendarSpan?, in layout: ShellLayout, fitsWeek: Bool) -> CalendarSpan {
        guard let chosen, offered(in: layout).contains(chosen) else {
            return .default(in: layout, fitsWeek: fitsWeek)
        }

        return chosen
    }

    /// A seven-column grid is offered only in the three-panel split: on a phone each column is a
    /// few points wide and titles wrap a letter to a line. A phone turned sideways has the width
    /// but little height, and its calendar is half the screen beside the list.
    static func offered(in layout: ShellLayout) -> [CalendarSpan] {
        layout == .split ? allCases : [.day, .threeDays, .month]
    }
}

/// A `Date` as the wall-clock string the workspace speaks.
///
/// Built from components, not a `DateFormatter`: a formatter is shared mutable state in a
/// `static let`, costly to build, and follows the reader's calendar, so a Buddhist-calendar
/// device would write 2569. No time zone conversion: the stored value is a wall clock in the
/// user's current zone.
enum WallClockDay {
    private static var gregorian: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        return calendar
    }

    /// `YYYY-MM-DD`, which is how a calendar column is addressed.
    static func string(from date: Date) -> String {
        let parts = gregorian.dateComponents([.year, .month, .day], from: date)
        return String(
            format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// `YYYY-MM-DDTHH:MM:SS`, for the current-time indicator.
    static func instant(from date: Date) -> String {
        let parts = gregorian.dateComponents(
            [.year, .month, .day, .hour, .minute, .second], from: date)
        return String(
            format: "%04d-%02d-%02dT%02d:%02d:%02d",
            parts.year ?? 0, parts.month ?? 0, parts.day ?? 0,
            parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0)
    }
}
