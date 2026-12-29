#if DEBUG
    import Foundation
    import PikosSupport

    /// An open made slow by a UI test, so it can act before the workspace opens. The test asks with a
    /// file beside the workspace, since the icon and a link start Pikos without the test's environment.
    /// The file goes when the wait ends, which tells the test the open is no longer held.
    enum SlowOpen {
        static func wait() async {
            guard let folder = try? WorkspaceLocation.databaseURL().deletingLastPathComponent() else { return }
            let file = folder.appendingPathComponent("open-delay-ms.txt")
            guard let delay = (try? String(contentsOf: file, encoding: .utf8)).flatMap(Int.init) else { return }

            try? await Task.sleep(for: .milliseconds(delay))
            try? FileManager.default.removeItem(at: file)
        }
    }
#endif
