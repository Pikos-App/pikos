import Foundation

/// A time of day as Pikos writes it: `3:00pm`, minutes always, the period lowercase and whole, or
/// `15:00` where `locale` keeps a 24-hour clock. `Locale.current` carries the device's own switch.
///
/// Mirror of `packages/core/src/format/formatTime.ts`, so the phone, its widgets and the desktop write
/// the same 8am the same way. The calendar's hour lines and block ranges have no room for `:00`, and
/// write the same clock shorter through `hourLabel` and `range`.
public enum ClockTime {
    public static func string(hour: Int, minute: Int, locale: Locale = .current) -> String {
        let minutes = digits(minute, atLeast: 2, locale: locale)
        if is24Hour(locale) { return "\(digits(hour, atLeast: 2, locale: locale)):\(minutes)" }

        return "\(twelveHour(hour, locale: locale)):\(minutes)\(period(hour))"
    }

    /// A stored wall clock's time as it was written, nil for a day alone. Never by way of a `Date`: on
    /// the night clocks go forward 02:30 is no instant, and would read as 3:30.
    public static func string(of stamp: String, locale: Locale = .current) -> String? {
        guard let time = wallClock(stamp) else { return nil }

        return string(hour: time.hour, minute: time.minute, locale: locale)
    }

    /// A calendar block's time: "9–10:30am" when both ends share a period, "11:30am–1pm" when they
    /// don't, "11:00–12:30" on a 24-hour clock, and "3pm" without a later end. A block over two or more
    /// midnights names the day on each end, "10am Tue – 5pm Thu".
    public static func range(start: String, end: String?, locale: Locale = .current) -> String? {
        guard let from = wallClock(start) else { return nil }
        guard let end, end > start, let to = wallClock(end) else {
            return rangeEnd(from, withPeriod: true, locale: locale)
        }

        if crossesTwoMidnights(from: start, to: end),
            let firstDay = weekday(of: start, locale: locale), let lastDay = weekday(of: end, locale: locale)
        {
            let first = rangeEnd(from, withPeriod: true, locale: locale)
            let last = rangeEnd(to, withPeriod: true, locale: locale)
            return "\(first) \(firstDay) – \(last) \(lastDay)"
        }

        let sharesPeriod = period(from.hour) == period(to.hour)
        let first = rangeEnd(from, withPeriod: !sharesPeriod, locale: locale)
        return "\(first)–\(rangeEnd(to, withPeriod: true, locale: locale))"
    }

    /// A page's time on a chip: its `range` with a later end, otherwise the whole "3:00pm" that every
    /// time outside the calendar is written as.
    public static func chip(start: String, end: String?, locale: Locale = .current) -> String? {
        let hasEnd = end.map { $0 > start && wallClock($0) != nil } ?? false
        return hasEnd ? range(start: start, end: end, locale: locale) : string(of: start, locale: locale)
    }

    /// An hour gridline's label: "3pm", or "15" on a 24-hour clock.
    public static func hourLabel(_ hour: Int, locale: Locale = .current) -> String {
        let hour = hour % 24
        if is24Hour(locale) { return digits(hour, atLeast: 2, locale: locale) }

        return "\(twelveHour(hour, locale: locale))\(period(hour))"
    }

    private static func wallClock(_ stamp: String) -> (hour: Int, minute: Int)? {
        let halves = stamp.split(separator: "T")
        guard halves.count == 2 else { return nil }
        let time = halves[1].split(separator: ":").compactMap { Int($0) }
        guard time.count >= 2, (0...23).contains(time[0]), (0...59).contains(time[1]) else { return nil }

        return (time[0], time[1])
    }

    /// `string` less `:00` on the hour. On a 24-hour clock it is `string` itself, since a bare `11`
    /// beside `12:30` doesn't read as a time.
    private static func rangeEnd(_ time: (hour: Int, minute: Int), withPeriod: Bool, locale: Locale) -> String {
        if is24Hour(locale) { return string(hour: time.hour, minute: time.minute, locale: locale) }

        let minutes = time.minute == 0 ? "" : ":\(digits(time.minute, atLeast: 2, locale: locale))"
        return "\(twelveHour(time.hour, locale: locale))\(minutes)\(withPeriod ? period(time.hour) : "")"
    }

    /// An end exactly at midnight touches that midnight without crossing it.
    private static func crossesTwoMidnights(from start: String, to end: String) -> Bool {
        let calendar = Calendar(identifier: .gregorian)
        guard let first = DayLabel.date(from: String(start.prefix(10)), in: calendar),
            let last = DayLabel.date(from: String(end.prefix(10)), in: calendar),
            let endTime = wallClock(end)
        else { return false }

        let endsAtMidnight = endTime == (0, 0)
        return DayLabel.days(from: first, to: last, in: calendar) - (endsAtMidnight ? 1 : 0) >= 2
    }

    private static func weekday(of stamp: String, locale: Locale) -> String? {
        let calendar = Calendar(identifier: .gregorian)
        return DayLabel.date(from: String(stamp.prefix(10)), in: calendar)?
            .formatted(.gregorianDay(in: calendar).weekday(.abbreviated).locale(locale))
    }

    private static func is24Hour(_ locale: Locale) -> Bool {
        [.zeroToTwentyThree, .oneToTwentyFour].contains(locale.hourCycle)
    }

    private static func twelveHour(_ hour: Int, locale: Locale) -> String {
        digits(hour % 12 == 0 ? 12 : hour % 12, locale: locale)
    }

    private static func period(_ hour: Int) -> String { hour < 12 ? "am" : "pm" }

    /// A number in the digits `locale` writes, as the system's own dates beside it are.
    static func digits(_ number: Int, atLeast length: Int = 1, locale: Locale) -> String {
        let isLatin = locale.numberingSystem.identifier == "latn"
        if isLatin { return String(format: "%0\(length)d", number) }

        return number.formatted(.number.precision(.integerLength(length...)).grouping(.never).locale(locale))
    }

    /// The instant's hour and minute in `calendar`'s zone.
    public static func string(_ date: Date, calendar: Calendar = .current, locale: Locale = .current) -> String {
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        return string(hour: parts.hour ?? 0, minute: parts.minute ?? 0, locale: locale)
    }
}
