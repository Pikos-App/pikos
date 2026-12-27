import PikosSupport
import SwiftUI

extension View {
    /// Play a success for each change the store lands, and an error with each failure alert.
    func writeFeedback() -> some View {
        modifier(WriteFeedback())
    }
}

/// Applied once, at the root, so a change feels the same from any screen.
private struct WriteFeedback: ViewModifier {
    @Environment(WorkspaceStore.self) private var store

    func body(content: Content) -> some View {
        content
            .sensoryFeedback(trigger: store.landings) { _, _ in
                FeedbackRecord.note("success", in: .played)
                return .success
            }
            .sensoryFeedback(trigger: store.failure != nil) { _, isShown in
                guard isShown else { return nil }

                FeedbackRecord.note("error", in: .played)
                return .error
            }
    }
}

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
