import Foundation
import PikosCore

/// How a page stands, read from the word the workspace stores.
public enum PageStatus: String, Sendable {
    case open = "not_started"
    case done
    case skipped

    /// A word this build doesn't know reads as open, so the page stays in reach.
    public init(stored: String) {
        self = PageStatus(rawValue: stored) ?? .open
    }

    public var isClosed: Bool { self != .open }

    /// What a closed page's row says it is, for VoiceOver.
    public var spoken: String? {
        switch self {
        case .open: return nil
        case .done: return String(localized: "Completed")
        case .skipped: return String(localized: "Skipped")
        }
    }
}

extension PageSummary {
    public var pageStatus: PageStatus { PageStatus(stored: status) }
}

extension Page {
    public var pageStatus: PageStatus { PageStatus(stored: status) }
}

extension CalendarEntry {
    public var pageStatus: PageStatus { PageStatus(stored: status) }
}
