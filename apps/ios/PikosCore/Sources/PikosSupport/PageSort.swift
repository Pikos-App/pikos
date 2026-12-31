import Foundation
import PikosCore

/// The orders a list can be put in: the desktop's four modes (`SortMode` in `@pikos/core`). The
/// workspace's list read does the ordering.
public enum PageSort {
    public enum Mode: String, CaseIterable, Sendable {
        case manual, date, title, priority

        public var label: String {
            switch self {
            case .manual: return "Manual"
            case .date: return "Date"
            case .title: return "Title"
            case .priority: return "Priority"
            }
        }

        /// The order of a list nobody has sorted: a calendar's folder reads by date, as on the desktop.
        public static func unsorted(isCalendarFolder: Bool) -> Mode {
            isCalendarFolder ? .date : .manual
        }

        /// This order as the workspace's own list read takes it.
        public var listSort: ListSort {
            switch self {
            case .manual: return .manual
            case .date: return .date
            case .title: return .title
            case .priority: return .priority
            }
        }
    }

    /// A wall clock every stored value can be compared as.
    ///
    /// Zero-padded ISO compares correctly as text, which is what lets this
    /// stay string arithmetic. A timed value is already one. An all-day value
    /// becomes the end of its day, after everything timed that day and before
    /// the next day's midnight.
    static func instant(of iso: String) -> String {
        iso.contains("T") ? iso : iso + "T24:00:00"
    }
}
