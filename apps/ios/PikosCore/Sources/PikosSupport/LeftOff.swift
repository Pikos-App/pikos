import Foundation

/// Where the reader was when the app was put away.
public struct LeftOff: Codable, Equatable, Sendable {
    public static let file = KeptFile<LeftOff>(name: "left-off.json")

    /// The app opens on Today, and a note from three days ago over the morning's list breaks that, so
    /// the reader is put back only within a few hours of leaving.
    static let window: TimeInterval = 4 * 60 * 60

    public let pageId: String?
    let leftAt: Date

    public init(pageId: String?, leftAt: Date = Date()) {
        self.pageId = pageId
        self.leftAt = leftAt
    }

    public func isRecent(now: Date = Date()) -> Bool {
        now.timeIntervalSince(leftAt) < Self.window
    }
}
