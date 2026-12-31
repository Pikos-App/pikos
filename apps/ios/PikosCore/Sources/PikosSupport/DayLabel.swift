import Foundation

/// What a `YYYY-MM-DD` day is called in a list, and how to produce one.
///
/// The shared Rust stops at the date, so the naming happens here against the
/// reader's own locale instead of a second locale implementation there.
///
/// A `YYYY-MM-DD` in this app is always a proleptic Gregorian date, because
/// that is what SQLite holds and what the Rust compares. The reader's calendar
/// never decides how one is parsed or written: a device on the Buddhist calendar
/// numbers 2026 as 2569, and a key built from that matches no row and empties the
/// view with nothing logged. Hence [`gregorian(like:)`], which borrows only the
/// time zone from the caller's calendar.
public enum DayLabel {
    /// "Today", "Tomorrow", or a short date in the reader's locale.
    ///
    /// `today` is passed in, not read from the clock, so a list can't disagree
    /// with itself across midnight and a test can stand on both sides of it.
    ///
    /// Falls back to the raw date for anything it cannot read: a stamp shown as
    /// itself is a visible fault, and a plausible wrong date is not.
    public static func relative(
        _ date: String, today: String, calendar: Calendar = .current
    ) -> String {
        if date == today { return "Today" }
        guard let day = self.date(from: date, in: calendar) else { return date }

        if isTomorrow(date, today: today, calendar: calendar) { return "Tomorrow" }

        return day.formatted(.gregorianDay(in: calendar).weekday(.abbreviated).day().month(.abbreviated))
    }

    /// A page's day on a chip: `relative`, or its first and last days when it covers more than one.
    public static func chip(
        start: String, end: String?, today: Date, calendar: Calendar = .current
    ) -> String {
        let firstDay = String(start.prefix(10))
        let lastDay = String((end ?? start).prefix(10))
        guard lastDay > firstDay else {
            return relative(firstDay, today: self.today(calendar, now: today), calendar: calendar)
        }

        return RowDate(start: firstDay, end: lastDay, calendar: calendar).text(today: today)
    }

    /// Whether `date` is the day after `today`, both `YYYY-MM-DD`.
    public static func isTomorrow(_ date: String, today: String, calendar: Calendar = .current) -> Bool {
        guard let day = self.date(from: date, in: calendar), let todayDate = self.date(from: today, in: calendar)
        else { return false }

        return days(from: todayDate, to: day, in: calendar) == 1
    }

    /// When a page is, as a sentence's ending: "tomorrow, 3:00pm", "Thu, Dec 17". A day with no
    /// time names only the day.
    public static func dayAndTime(
        _ start: String, today: String, calendar: Calendar = .current, locale: Locale = .current
    ) -> String {
        let day = relative(String(start.prefix(10)), today: today, calendar: calendar)
        let isWord = day == "Today" || day == "Tomorrow"
        let spokenDay = isWord ? day.lowercased() : day

        guard let time = ClockTime.string(of: start, locale: locale) else { return spokenDay }

        return "\(spokenDay), \(time)"
    }

    /// When a ticked repeating page is next due: "Back tomorrow, 9:30am", "Back Thu, Dec 17". Mirror of
    /// `formatComesBack` in `packages/core/src/format/pageDateLabel.ts`.
    public static func comesBack(
        _ start: String, today: String, calendar: Calendar = .current, locale: Locale = .current
    ) -> String {
        "Back \(dayAndTime(start, today: today, calendar: calendar, locale: locale))"
    }

    /// What an open repeating page says once a date of it is ticked: "Mon, Jun 15 is done. This is the
    /// next one: tomorrow, 9:30am". Mirror of `formatDateDone` in
    /// `packages/core/src/format/pageDateLabel.ts`.
    public static func dateDone(
        _ date: String, count: Int, next: String, today: String, calendar: Calendar = .current,
        locale: Locale = .current
    ) -> String {
        let isOne = count == 1
        let finished = isOne ? "\(short(date, calendar: calendar)) is done" : "\(count) days are done"
        let nextDay = dayAndTime(next, today: today, calendar: calendar, locale: locale)

        return "\(finished). This is the next one: \(nextDay)"
    }

    /// A typed date read back by its weekday, so it needn't be worked out: "Fri, Sep 18 · 4:00pm", or
    /// "Fri, Sep 18" with no time.
    public static func readBack(
        _ start: String, calendar: Calendar = .current, locale: Locale = .current
    ) -> String {
        let day = short(String(start.prefix(10)), calendar: calendar)
        guard let time = ClockTime.string(of: start, locale: locale) else { return day }

        return "\(day) · \(time)"
    }

    /// A bare day for listing several at once, in the reader's locale order.
    ///
    /// Never relative: in a list of missed days "Today" would read as a mistake.
    /// Falls back to the raw date, like [`relative`].
    public static func short(_ date: String, calendar: Calendar = .current) -> String {
        guard let day = self.date(from: date, in: calendar) else { return date }
        return day.formatted(.gregorianDay(in: calendar).weekday(.abbreviated).day().month(.abbreviated))
    }

    /// The number a calendar cell shows for a day, in the reader's digits.
    public static func number(_ day: String, locale: Locale = .current) -> String {
        Int(day.suffix(2)).map { ClockTime.digits($0, locale: locale) } ?? String(day.suffix(2))
    }

    /// How many days after `from`'s day `to`'s day is.
    ///
    /// Counted between noons: where a clock change skips midnight, that day starts at 01:00 and
    /// midnight to midnight comes out a day short.
    static func days(from: Date, to: Date, in calendar: Calendar) -> Int {
        let arithmetic = gregorian(like: calendar)
        func noon(_ date: Date) -> Date {
            var parts = arithmetic.dateComponents([.year, .month, .day], from: date)
            parts.hour = 12
            return arithmetic.date(from: parts) ?? date
        }

        return arithmetic.dateComponents([.day], from: noon(from), to: noon(to)).day ?? 0
    }

    /// Today, as the `YYYY-MM-DD` key the shared Rust compares against.
    ///
    /// Built by hand, not through a `DateFormatter`, which would write the
    /// device calendar's Buddhist or Japanese year into a storage key.
    public static func today(_ calendar: Calendar = .current, now: Date = Date()) -> String {
        let parts = gregorian(like: calendar).dateComponents([.year, .month, .day], from: now)
        guard let year = parts.year, let month = parts.month, let day = parts.day else { return "" }
        return String(format: "%04d-%02d-%02d", year, month, day)
    }

    /// A `YYYY-MM-DD` string as noon on that day, in the caller's time zone.
    ///
    /// Noon, not midnight: a zone that springs forward at 00:00 has no midnight
    /// on that date, and asking for it yields nil or the previous day.
    public static func date(from day: String, in calendar: Calendar = .current) -> Date? {
        let parts = day.split(separator: "-")
        guard parts.count == 3,
            let year = Int(parts[0]), let month = Int(parts[1]), let dayOfMonth = Int(parts[2]),
            (1...12).contains(month), (1...31).contains(dayOfMonth)
        else { return nil }
        let arithmetic = gregorian(like: calendar)
        return arithmetic.date(
            from: DateComponents(
                calendar: arithmetic, timeZone: arithmetic.timeZone,
                year: year, month: month, day: dayOfMonth, hour: 12))
    }

    /// A Gregorian calendar in the same time zone as `calendar`.
    ///
    /// Internal, not private, so `StorageTimestamp.wallClock` shares the one
    /// "force Gregorian, keep the zone" rather than keeping a copy.
    ///
    /// The time zone is the caller's; the numbering system is not, since the
    /// database has one answer.
    static func gregorian(like calendar: Calendar) -> Calendar {
        if calendar.identifier == .gregorian { return calendar }
        var copy = Calendar(identifier: .gregorian)
        copy.timeZone = calendar.timeZone
        copy.locale = calendar.locale
        return copy
    }
}
