import Foundation

extension Calendar {
    /// The calendar a day is laid out and named in: this one where its months and days are the
    /// Gregorian ones and only its years are counted differently, the Gregorian one otherwise.
    ///
    /// Stored days, the calendar's day numbers and repeat rules are all Gregorian, so a Hebrew or
    /// Islamic month name beside them would say a page is on a day it isn't.
    public var withGregorianMonths: Calendar {
        switch identifier {
        case .gregorian, .buddhist, .japanese, .republicOfChina: return self
        default: return DayLabel.gregorian(like: self)
        }
    }
}

extension FormatStyle where Self == Date.FormatStyle {
    /// `.dateTime` for anything that names a day, month or year, in ``Foundation/Calendar/withGregorianMonths``.
    public static var gregorianDay: Date.FormatStyle { gregorianDay(in: .current) }

    static func gregorianDay(in calendar: Calendar) -> Date.FormatStyle {
        var style = Date.FormatStyle.dateTime
        style.calendar = calendar.withGregorianMonths
        style.timeZone = calendar.timeZone
        return style
    }
}
