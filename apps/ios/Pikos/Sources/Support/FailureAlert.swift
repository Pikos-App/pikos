import SwiftUI

extension View {
    /// Say what the store couldn't do. SwiftUI closes a sheet to show an alert from the view under
    /// it, or shows neither while the sheet is still rising, so a sheet says it itself and the view
    /// under it holds its own back meanwhile.
    func failureAlert(isHeld: Bool) -> some View {
        modifier(FailureAlert(isHeld: isHeld))
    }
}

private struct FailureAlert: ViewModifier {
    let isHeld: Bool

    @Environment(WorkspaceStore.self) private var store

    func body(content: Content) -> some View {
        content.alert(
            store.failure?.title ?? "",
            isPresented: Binding(
                get: { store.failure != nil && !isHeld },
                set: { if !$0 { store.failure = nil } }
            ),
            actions: { Button("OK", role: .cancel) {} },
            message: { Text(store.failure?.message ?? "") }
        )
    }
}
