import Foundation

/// Where the reader was when the app was put away.
public struct LeftOff: Codable, Equatable, Sendable {
    public static let file = KeptFile<LeftOff>(name: "left-off.json")

    /// The app opens on Today, and a note from three days ago over the morning's list breaks that, so
    /// the reader is put back only within a few hours of leaving.
    static let window: TimeInterval = 4 * 60 * 60

    public enum View: Codable, Equatable, Sendable {
        case today, upcoming, inbox
        case folder(id: String)
    }

    public let pageId: String?
    public let view: View
    /// The app's own names for the pane on screen and the calendar's span, nil for a span never chosen.
    public let pane: String
    public let span: String?
    let leftAt: Date

    public init(pageId: String?, view: View, pane: String, span: String?, leftAt: Date = Date()) {
        self.pageId = pageId
        self.view = view
        self.pane = pane
        self.span = span
        self.leftAt = leftAt
    }

    /// Counted either way round, so a clock set back since leaving doesn't make every launch recent.
    public func isRecent(now: Date = Date()) -> Bool {
        abs(now.timeIntervalSince(leftAt)) < Self.window
    }
}
