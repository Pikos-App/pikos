import SwiftUI

extension View {
    /// Say what went wrong with a calendar account, held back as `failureAlert(isHeld:)` is.
    func syncProblemAlert(isHeld: Bool) -> some View {
        modifier(SyncProblemAlert(isHeld: isHeld))
    }
}

private struct SyncProblemAlert: ViewModifier {
    let isHeld: Bool

    @Environment(CalendarSyncStore.self) private var sync

    func body(content: Content) -> some View {
        content.alert(
            sync.problem?.isRetryable == true ? "Could not reach the server" : "Sync problem",
            isPresented: Binding(
                get: { sync.problem != nil && !isHeld },
                set: { if !$0 { sync.problem = nil } }
            ),
            presenting: sync.problem,
            actions: { _ in Button("OK", role: .cancel) {} },
            message: { Text($0.message) }
        )
    }
}
