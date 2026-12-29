import SwiftUI

extension View {
    /// Shows a sign of waiting only once the wait is long enough to notice, so a quick read doesn't
    /// flash one. It keeps its room meanwhile.
    func appearsLate() -> some View {
        modifier(AppearsLate())
    }
}

private struct AppearsLate: ViewModifier {
    @State private var isShown = false

    private static let patience: Duration = .milliseconds(400)

    func body(content: Content) -> some View {
        content
            .opacity(isShown ? 1 : 0)
            .task {
                do {
                    try await Task.sleep(for: Self.patience)
                } catch {
                    return
                }

                isShown = true
            }
    }
}
