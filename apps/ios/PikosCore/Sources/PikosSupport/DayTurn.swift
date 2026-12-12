import Foundation

/// The moment the reader's day became another one, at midnight or by crossing time zones.
public struct DayTurn {
    private let oldToday: Date
    private let calendar: Calendar

    /// Nil while it is still the day last seen.
    public init?(from lastSeen: Date, to now: Date, calendar: Calendar) {
        let isSameDay = calendar.isDate(lastSeen, inSameDayAs: now)
        if isSameDay { return nil }

        oldToday = lastSeen
        self.calendar = calendar
    }

    /// A calendar left on today follows it. One turned to another week was put there, and stays.
    public func movesCalendar(showing days: [Date]) -> Bool {
        days.contains { calendar.isDate($0, inSameDayAs: oldToday) }
    }
}
