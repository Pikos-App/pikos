#if canImport(UIKit)

import UIKit

/// One editor loaded ahead of the page that will show in it, since loading one takes longer than a page
/// takes to open.
///
/// A page takes the editor for good and another is loaded after it, so no page is shown in an editor that
/// has held another's words, undo or caret. With none waiting, a page loads its own.
@MainActor
public final class ReadyEditor {
    public static let shared = ReadyEditor()

    private var waiting: EditorWebView.Coordinator?
    private var isDue = false

    /// Making a webview holds the main thread, so it waits for the page or the launch before it to finish
    /// drawing.
    private static let delay: Duration = .seconds(1)

    private init() {
        NotificationCenter.default.addObserver(
            self, selector: #selector(memoryIsShort), name: UIApplication.didReceiveMemoryWarningNotification,
            object: nil)
    }

    /// Loads an editor once the app has a moment, unless one is waiting.
    public func prepareSoon(assetRoot: URL) {
        guard waiting == nil, !isDue else { return }

        isDue = true
        Task {
            try? await Task.sleep(for: Self.delay)
            // The default mode, which the run loop leaves while a finger is scrolling.
            RunLoop.main.perform(inModes: [.default]) {
                MainActor.assumeIsolated { self.prepare(assetRoot: assetRoot) }
            }
        }
    }

    private func prepare(assetRoot: URL) {
        isDue = false
        let isAway = UIApplication.shared.applicationState == .background
        guard waiting == nil, !isAway else { return }

        let editor = EditorWebView.Coordinator(assetRoot: assetRoot)
        editor.prepare()
        waiting = editor
    }

    func take(assetRoot: URL) -> EditorWebView.Coordinator? {
        guard let editor = waiting, editor.assetRoot == assetRoot else { return nil }

        waiting = nil
        return editor
    }

    func drop() {
        waiting?.discard()
        waiting = nil
    }

    @objc private func memoryIsShort() { drop() }
}

#endif
