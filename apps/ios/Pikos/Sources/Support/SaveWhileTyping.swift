import SwiftUI

extension View {
    /// Save what is being typed at most this long after its first unsaved keystroke, however long the
    /// typing goes on, so an app that is killed loses only the last moment. Waiting for a pause would
    /// lose everything typed since the last one.
    ///
    /// Leaving the screen drops a save still waiting, so the screen saves on its own way out.
    func saveWhileTyping<Typed: Equatable>(_ typed: Typed, save: @escaping @MainActor () async -> Void) -> some View {
        modifier(SaveWhileTyping(typed: typed, save: save))
    }
}

private struct SaveWhileTyping<Typed: Equatable>: ViewModifier {
    let typed: Typed
    let save: @MainActor () async -> Void

    @State private var waiting: Task<Void, Never>?

    /// The desktop editor's shortest save delay.
    private static var delay: Duration { .milliseconds(800) }

    func body(content: Content) -> some View {
        content
            .onChange(of: typed) { _, _ in
                guard waiting == nil else { return }

                waiting = Task {
                    try? await Task.sleep(for: Self.delay)
                    waiting = nil
                    guard !Task.isCancelled else { return }

                    await save()
                }
            }
            .onDisappear { waiting?.cancel() }
    }
}
