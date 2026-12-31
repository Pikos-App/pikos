import Foundation
import PikosSupport

/// What was played, said and animated, a line each, in a UI test's own workspace folder: the
/// simulator has no haptics or VoiceOver for a test to check, and a test can't see motion.
enum FeedbackRecord {
    enum Kind: String {
        case played, spoken, moved
    }

    static func note(_ line: String, in kind: Kind) {
        #if DEBUG
            guard let folder = ProcessInfo.processInfo.environment[WorkspaceLocation.workspaceOverrideKey] else { return }
            let file = URL(fileURLWithPath: folder).appendingPathComponent("\(kind.rawValue).txt")
            let earlier = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
            try? (earlier + line + "\n").write(to: file, atomically: true, encoding: .utf8)
        #endif
    }
}
