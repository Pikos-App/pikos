import Foundation

/// The date at the end of a page's row: "Tomorrow 3:00pm", "Dec 17", "Dec 17 – Dec 19".
public struct RowDate {
    private let stored: String
    private let storedEnd: String?
    private let start: Date?
    private let lastDay: Date?
    private let isAllDay: Bool
    private let calendar: Calendar

    public init(start: String, end: String?, calendar: Calendar = .current) {
        stored = start
        storedEnd = end
        isAllDay = !start.contains("T")
        self.calendar = calendar.withGregorianMonths
        self.start = StorageTimestamp.wallClock(start, in: calendar)

        let coversDays = isAllDay && end.map { !$0.contains("T") && $0 > start } ?? false
        lastDay = coversDays ? end.flatMap { StorageTimestamp.wallClock($0, in: calendar) } : nil
    }

    /// The stored string itself when it can't be read.
    public func text(today: Date, locale: Locale = .current) -> String {
        guard let start else { return stored }

        let monthAndDay = Date.FormatStyle.gregorianDay(in: calendar).month(.abbreviated).day()
        if let lastDay { return start.formatted(monthAndDay) + " – " + lastDay.formatted(monthAndDay) }

        let time = ClockTime.string(of: stored, locale: locale) ?? ""
        switch DayLabel.days(from: today, to: start, in: calendar) {
        case 0: return isAllDay ? String(localized: "Today") : time
        case 1: return isAllDay ? String(localized: "Tomorrow") : String(localized: "Tomorrow \(time)")
        case -1: return isAllDay ? String(localized: "Yesterday") : String(localized: "Yesterday \(time)")
        default: break
        }

        let isThisYear = calendar.isDate(start, equalTo: today, toGranularity: .year)
        let day = start.formatted(isThisYear ? monthAndDay : monthAndDay.year())
        return isAllDay ? day : "\(day), \(time)"
    }

    /// A page on now by when it ends: "Now, until 8:00am", with the weekday when that is another day,
    /// "Now, until Wed 1:00am".
    public func untilEnd(today: Date, locale: Locale = .current) -> String {
        guard let storedEnd, let time = ClockTime.string(of: storedEnd, locale: locale),
            let end = StorageTimestamp.wallClock(storedEnd, in: calendar)
        else { return String(localized: "Now") }

        let endsToday = DayLabel.days(from: today, to: end, in: calendar) == 0
        if endsToday { return String(localized: "Now, until \(time)") }

        let weekday = end.formatted(.gregorianDay(in: calendar).weekday(.abbreviated).locale(locale))
        return String(localized: "Now, until \(weekday) \(time)")
    }
}
