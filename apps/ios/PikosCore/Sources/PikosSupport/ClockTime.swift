import Foundation

/// A time of day as Pikos writes it: `3:00pm`, minutes always, the period lowercase and whole, or
/// `15:00` where `locale` keeps a 24-hour clock. `Locale.current` carries the device's own switch.
///
/// Mirror of `formatClockTime` in `packages/core/src/format/formatTime.ts`, so the phone, its
/// widgets and the desktop write the same 8am the same way. The one place that does not use it is
/// an hour gridline ("3 PM" or "15"), which is too narrow for the minutes.
public enum ClockTime {
    public static func string(hour: Int, minute: Int, locale: Locale = .current) -> String {
        let is24Hour = [.zeroToTwentyThree, .oneToTwentyFour].contains(locale.hourCycle)
        let minutes = digits(minute, atLeast: 2, locale: locale)
        if is24Hour { return "\(digits(hour, atLeast: 2, locale: locale)):\(minutes)" }

        let clock = hour % 12 == 0 ? 12 : hour % 12
        return "\(digits(clock, locale: locale)):\(minutes)\(hour < 12 ? "am" : "pm")"
    }

    /// A stored wall clock's time as it was written, nil for a day alone. Never by way of a `Date`: on
    /// the night clocks go forward 02:30 is no instant, and would read as 3:30.
    public static func string(of stamp: String, locale: Locale = .current) -> String? {
        let halves = stamp.split(separator: "T")
        guard halves.count == 2 else { return nil }
        let time = halves[1].split(separator: ":").compactMap { Int($0) }
        guard time.count >= 2, (0...23).contains(time[0]), (0...59).contains(time[1]) else { return nil }

        return string(hour: time[0], minute: time[1], locale: locale)
    }

    /// A block's "9:00am – 9:45am", or its start alone without a later end.
    public static func range(start: String, end: String?, locale: Locale = .current) -> String? {
        guard let from = string(of: start, locale: locale) else { return nil }
        guard let end, end > start, let to = string(of: end, locale: locale) else { return from }

        return "\(from) – \(to)"
    }

    /// An hour gridline's label: "3 PM", or "15" on a 24-hour clock. Written on a day in UTC, which has
    /// every hour: counted from a real midnight, the labels after a clock change are an hour out.
    public static func hourLabel(_ hour: Int, locale: Locale = .current) -> String {
        var style = Date.FormatStyle(locale: locale, calendar: utc, timeZone: utc.timeZone)
        style = style.hour()

        return Date(timeIntervalSinceReferenceDate: Double(hour % 24) * 3600).formatted(style)
    }

    private static let utc: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar
    }()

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
