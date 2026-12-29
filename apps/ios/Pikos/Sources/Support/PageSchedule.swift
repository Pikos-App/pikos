import PikosSupport

/// When a page is, as the workspace stores it: a day or a wall-clock start, and an end if it has one.
struct PageSchedule: Codable, Equatable {
    var start: String
    var end: String?

    var day: String { String(start.prefix(10)) }
    var isAllDay: Bool { CalendarGeometry.isAllDay(start) }

    /// On another day, at the same time and for as long.
    func moved(toDay day: String) -> PageSchedule {
        let moved = ScheduleShift.move(start: start, end: end, toDay: day)
        return PageSchedule(start: moved.start, end: moved.end)
    }
}
