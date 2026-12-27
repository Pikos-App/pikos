import Foundation

/// The lines under "All done for today". Mirror of `finishedDayLines` in
/// `packages/core/src/format/finishedDay.ts`.
public enum FinishedDay {
    public static func finished(_ count: Int) -> String {
        count == 1 ? "You finished 1 page." : "You finished \(count) pages."
    }

    /// What tomorrow starts with, given its first page and how many it holds.
    public static func tomorrow(title: String, start: String, total: Int, locale: Locale = .current) -> String {
        let name = title.isEmpty ? "Untitled" : title
        let time = ClockTime.string(of: start, locale: locale).map { " at \($0)" } ?? ""
        let more = total > 1 ? ", and \(total - 1) more" : ""

        return "Tomorrow starts with \(name)\(time)\(more)."
    }
}
