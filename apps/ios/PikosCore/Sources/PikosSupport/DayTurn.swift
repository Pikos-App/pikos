import Foundation

/// The reader's day or time zone having changed since the app last looked at the clock.
public struct DayTurn {
    private let oldToday: Date
    private let oldCalendar: Calendar
    private let calendar: Calendar
    private let isNewDay: Bool

    /// Nil while it is still the day last seen, in the zone it was seen in. Each moment's day is read
    /// in its own zone, since that is the day the reader saw.
    public init?(from lastSeen: Date, in oldZone: TimeZone, to now: Date, calendar: Calendar) {
        var oldCalendar = calendar
        oldCalendar.timeZone = oldZone
        isNewDay = DayLabel.today(oldCalendar, now: lastSeen) != DayLabel.today(calendar, now: now)

        let isNewZone = oldZone != calendar.timeZone
        guard isNewDay || isNewZone else { return nil }

        oldToday = lastSeen
        self.oldCalendar = oldCalendar
        self.calendar = calendar
    }

    /// A calendar left on today follows it. One turned to another week was put there, and stays.
    public func movesCalendar(on anchor: Date, showing span: CalendarSpan) -> Bool {
        guard isNewDay else { return false }

        return span.ownDays(anchoredOn: anchor, calendar: oldCalendar).contains {
            oldCalendar.isDate($0, inSameDayAs: oldToday)
        }
    }

    /// An anchor that stays, on the day it named in the old zone: the same instant can be the day
    /// before or after in the new one.
    public func carried(_ anchor: Date) -> Date {
        let isSameZone = oldCalendar.timeZone == calendar.timeZone
        if isSameZone { return anchor }

        return DayLabel.date(from: DayLabel.today(oldCalendar, now: anchor), in: calendar) ?? anchor
    }
}
