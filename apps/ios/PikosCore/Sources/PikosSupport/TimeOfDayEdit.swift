import CoreGraphics
import Foundation
import PikosCore

/// Changing when in the day a page is, with its day already chosen.
public enum TimeOfDayEdit {
    /// The schedule a typed time gives a page on the day it starts: "9:05" keeps the page's length,
    /// "3pm for 45m" sets one. Nil when the text holds no time, or names another day, which is the
    /// date's to change.
    public static func typed(_ text: String, start: String, end: String?) -> (start: String, end: String?)? {
        let day = String(start.prefix(10))

        // Read from the day's first minute, since the parser takes a time that has passed as tomorrow's.
        guard let result = parseQuickAdd(input: text, reference: "\(day)T00:00:00"),
            case .single(let input) = result, let readStart = input.scheduledStart,
            let minute = CalendarGeometry.minutesIntoDay(readStart)
        else { return nil }

        // Midnight itself counts as passed, so "12am" comes back as the next day's.
        let isMidnight = minute == 0 && CalendarGeometry.day(of: readStart) == ScheduleShift.adding(1, to: day)
        guard isMidnight || CalendarGeometry.day(of: readStart) == day else { return nil }

        if let readEnd = input.scheduledEnd {
            return ScheduleShift.move(start: readStart, end: readEnd, toDay: day)
        }
        return placed(at: minute, start: start, end: end)
    }

    /// A page put at `minute` of the day it starts on, its length kept. One that ends on a later day
    /// still does, where a drop on the calendar, which is given no day to end on, lets that go.
    public static func placed(at minute: Int, start: String, end: String?) -> (start: String, end: String?) {
        let day = String(start.prefix(10))
        let dropped = CalendarGeometry.dropSchedule(
            day: day, minute: minute, previousStart: start, previousEnd: end)
        guard let end, let lastDay = CalendarGeometry.day(of: end), lastDay > day else { return dropped }
        guard let startMinute = CalendarGeometry.minutesIntoDay(start),
            let endMinute = CalendarGeometry.minutesIntoDay(end)
        else {
            return (dropped.start, ScheduleShift.ending(start: dropped.start, end: nil, onDay: lastDay))
        }

        let minutesPerDay = 24 * 60
        let shifted = endMinute + minute - startMinute
        let daysOver = Int((Double(shifted) / Double(minutesPerDay)).rounded(.down))
        let endDay = ScheduleShift.adding(daysOver, to: lastDay) ?? lastDay
        return (dropped.start, CalendarGeometry.wallClock(day: endDay, minute: shifted - daysOver * minutesPerDay))
    }

    /// Where a block that started at `minute` lands once carried `distance` points down the day.
    /// It snaps to the quarter hour, but a wobble too small to reach one leaves a 9:05 at 9:05.
    public static func carried(from minute: Int, by distance: CGFloat, hourHeight: CGFloat) -> Int {
        let quarterHeight = hourHeight / 4
        guard quarterHeight > 0, abs(distance) >= quarterHeight / 2 else { return minute }

        let quarters = ((CGFloat(minute) / 15) + distance / quarterHeight).rounded()
        return min(max(0, Int(quarters) * 15), 24 * 60 - 15)
    }
}
