import PikosSupport
import UIKit
import os

/// Times what the person waits on, for the log and the sync report.
@MainActor
enum Waiting {
    private static let log = Logger(subsystem: "app.pikos", category: "timing")

    private static var timings = Timings()
    private static var started: [Timings.Action: ContinuousClock.Instant] = [:]
    private static var leftAt: ContinuousClock.Instant?

    /// For a wait that ends somewhere else. A second start replaces the first.
    static func started(_ action: Timings.Action) {
        started[action] = .now
    }

    /// A page asked for before the app is in use is what opened it, so the launch is part of the wait.
    static func startedPage() {
        let isLaunching = UIApplication.shared.applicationState != .active
        let launch = isLaunching ? started[.openPikos] : nil
        started[.startPage] = launch ?? .now
    }

    /// The person moved on before it ended.
    static func dropped(_ action: Timings.Action) {
        started[action] = nil
    }

    /// Does nothing when no such wait was started.
    static func ended(_ action: Timings.Action) {
        guard let since = started.removeValue(forKey: action) else { return }

        record(action, since: since)
    }

    /// What was started has failed, so whatever ends next isn't its end.
    static func gaveUp() {
        started.removeAll()
    }

    static func record(_ action: Timings.Action, since: ContinuousClock.Instant) {
        // iOS can suspend the app partway, and the clock runs on.
        let wasAway = UIApplication.shared.applicationState == .background || leftAt.map { since < $0 } ?? false
        guard !wasAway else { return }

        let ms = Int((ContinuousClock.now - since) / .milliseconds(1))
        WaitRecord.note("\(action.rawValue) \(ms)")
        if let line = timings.add(action, ms: ms) { log.notice("\(line, privacy: .public)") }
    }

    static func write() {
        for line in timings.takeLines() { log.notice("\(line, privacy: .public)") }
    }

    static func appLeft() {
        leftAt = .now
        write()
    }
}
