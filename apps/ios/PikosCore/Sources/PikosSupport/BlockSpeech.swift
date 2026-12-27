import Foundation
import PikosCore

/// What VoiceOver says for a page drawn on a calendar, timed, all-day or in Up next.
public enum BlockSpeech {
    public static func title(of entry: CalendarEntry) -> String {
        entry.title.isEmpty ? String(localized: "Untitled") : entry.title
    }

    /// `day` is the weekday or weekdays it's on, given where more than one day is on screen. `time` is
    /// left out of an all-day page's label.
    public static func label(
        for entry: CalendarEntry, day: String?, time: String?, continuesBefore: Bool = false,
        continuesAfter: Bool = false
    ) -> String {
        var parts = [title(of: entry)]

        if let day { parts.append(day) }

        if CalendarGeometry.isAllDay(entry.scheduledStart) {
            parts.append(String(localized: "all day"))
        } else if let time {
            parts.append(time)
        }

        if continuesBefore { parts.append(String(localized: "continued from the previous day")) }
        if continuesAfter { parts.append(String(localized: "continues into the next day")) }
        if entry.isRecurring { parts.append(String(localized: "repeating")) }

        switch entry.pageStatus {
        case .open: break
        case .done: parts.append(String(localized: "done"))
        case .skipped: parts.append(String(localized: "skipped"))
        }

        return parts.joined(separator: ", ")
    }
}
