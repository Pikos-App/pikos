import Foundation

/// What select mode's When says it did to the selected pages' dates.
public enum SelectedDates {
    /// `leftAlone` counts the pages a bulk change of date skips: repeating ones and a calendar's own.
    public static func notice(changed: Int, leftAlone: Int, toADay: Bool) -> String {
        let verb: String
        switch (toADay, changed) {
        case (false, 1): verb = String(localized: "Cleared the date")
        case (false, _): verb = String(localized: "Cleared \(changed) dates")
        case (true, 1): verb = String(localized: "Scheduled 1 page")
        case (true, _): verb = String(localized: "Scheduled \(changed) pages")
        }
        let tail =
            leftAlone > 0 ? " " + String(localized: "(\(leftAlone) repeating or from a calendar, left alone)") : ""

        return verb + tail
    }
}
