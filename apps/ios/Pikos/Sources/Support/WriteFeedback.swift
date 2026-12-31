import PikosSupport
import SwiftUI

extension View {
    /// Play what each change the store lands feels like, and an error with each failure alert.
    func writeFeedback() -> some View {
        modifier(WriteFeedback())
    }
}

/// Applied once, at the root, so a change feels the same from any screen.
private struct WriteFeedback: ViewModifier {
    @Environment(WorkspaceStore.self) private var store

    func body(content: Content) -> some View {
        content
            .sensoryFeedback(trigger: store.landing) { _, landing in
                FeedbackRecord.note(landing.kind.rawValue, in: .played)
                return landing.kind.feedback
            }
            .sensoryFeedback(trigger: store.failure != nil) { _, isShown in
                guard isShown else { return nil }

                FeedbackRecord.note("error", in: .played)
                return .error
            }
    }
}

/// A change worth feeling whose write has landed.
struct Landing: Equatable {
    enum Kind: String {
        case finished = "tap"
        /// A page went somewhere else, or was skipped.
        case moved = "light tap"
        /// The one use of the system's double buzz: nothing is left for today.
        case finishedTheDay = "success"

        var feedback: SensoryFeedback {
            switch self {
            case .finished: .impact(flexibility: .rigid)
            case .moved: .impact(weight: .light)
            case .finishedTheDay: .success
            }
        }
    }

    var kind = Kind.moved
    /// Tells two of one kind apart.
    var number = 0
}
