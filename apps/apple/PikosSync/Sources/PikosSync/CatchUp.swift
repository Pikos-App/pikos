import Foundation

/// Tells a fetch the person waits on from a routine one, so the syncing note shows for it however
/// little it brings. It's the first fetch in front of them since the app opened, or the first once
/// `dueAfter` has passed since the app was put away or, left open, since it last fetched, as after
/// the Mac sleeps. A fetch made while the app isn't in use is never one.
public struct CatchUp: Sendable {
    /// Well past the Mac's timed fetch, so one of those is never a catch-up while the app is in use.
    static let dueAfter: TimeInterval = 5 * 60

    public private(set) var isRunning = false

    /// Fetches overlap, as when the app comes back while a timed one runs.
    private var fetchesRunning = 0
    private var lastCurrent: Date?

    public init() {}

    public mutating func fetchStarted(isInUse: Bool, now: Date = Date()) {
        fetchesRunning += 1
        let isDue = lastCurrent.map { now.timeIntervalSince($0) >= Self.dueAfter } ?? true
        if isInUse && isDue {
            isRunning = true
        }
    }

    public mutating func fetchEnded(isInUse: Bool, now: Date = Date()) {
        fetchesRunning -= 1
        if fetchesRunning == 0 {
            isRunning = false
        }

        if isInUse {
            lastCurrent = now
        }
    }

    /// The app was put away. One put away before it caught up still has to when it comes back.
    public mutating func appLeft(now: Date = Date()) {
        let wasCurrent = lastCurrent != nil && !isRunning
        if wasCurrent {
            lastCurrent = now
        }
    }
}
