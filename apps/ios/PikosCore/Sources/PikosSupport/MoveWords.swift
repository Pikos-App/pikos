import Foundation

/// What a notice says happened to a page's date, in the desktop's words: "moved to Fri, Sep 18",
/// "now ends at 4:30pm". Mirror of `apps/desktop/src/shared/utils/dateMoveWords.ts`.
///
/// `from` is where the page was, nil for one that had no date.
public enum MoveWords {
    public static func page(
        from: String?, start: String, end: String?, today: String,
        calendar: Calendar = .current, locale: Locale = .current
    ) -> String {
        func place(_ stamp: String, from: String?) -> String {
            self.place(stamp, from: from, today: today, calendar: calendar, locale: locale)
        }

        guard isEndOnly(from: from, start: start) else {
            return String(localized: "moved to \(place(start, from: from))")
        }
        guard let end else {
            let isTimed = ClockTime.string(of: start, locale: locale) != nil
            return isTimed ? String(localized: "no longer has an end time") : String(localized: "now lasts one day")
        }

        if end.prefix(10) == start.prefix(10), let time = ClockTime.string(of: end, locale: locale) {
            return String(localized: "now ends at \(time)")
        }
        return String(localized: "now ends \(place(end, from: nil))")
    }

    public static func oneDate(
        of title: String, from: String?, start: String, end: String?, today: String,
        calendar: Calendar = .current, locale: Locale = .current
    ) -> String {
        let words = page(from: from, start: start, end: end, today: today, calendar: calendar, locale: locale)
        return String(localized: "This date of “\(title)” \(words)")
    }

    public static func following(of title: String, from: String?, start: String) -> String {
        isEndOnly(from: from, start: start)
            ? String(localized: "“\(title)” changed from this date on")
            : String(localized: "“\(title)” moved from this date on")
    }

    public static func everyDate(of title: String, from: String?, start: String) -> String {
        isEndOnly(from: from, start: start)
            ? String(localized: "Every date of “\(title)” changed")
            : String(localized: "Every date of “\(title)” moved")
    }

    /// A page whose end alone changed keeps its start, so calling that a move would be wrong.
    private static func isEndOnly(from: String?, start: String) -> Bool { from == start }

    /// Only what changed: the day, the time, or both as "Fri, Sep 18, 3:00pm".
    private static func place(
        _ stamp: String, from: String?, today: String, calendar: Calendar, locale: Locale
    ) -> String {
        let dayAndTime = DayLabel.dayAndTime(stamp, today: today, calendar: calendar, locale: locale)
        guard let from, let time = ClockTime.string(of: stamp, locale: locale) else { return dayAndTime }

        let isSameDay = from.prefix(10) == stamp.prefix(10)
        if isSameDay { return time }

        let isSameTime = from.dropFirst(10) == stamp.dropFirst(10)
        return isSameTime
            ? DayLabel.dayAndTime(String(stamp.prefix(10)), today: today, calendar: calendar, locale: locale)
            : dayAndTime
    }
}
