import Foundation

/// Each wait the app and the share sheet time, a line each, for a UI test to read. Written only where a
/// test has left the empty file beside the workspace: the icon, a link and the share sheet all start
/// Pikos without the test's environment, so the file is how it asks.
public enum WaitRecord {
    public static func note(_ line: String) {
        #if DEBUG
            guard let folder = try? WorkspaceLocation.databaseURL().deletingLastPathComponent() else { return }
            let file = folder.appendingPathComponent("waited.txt")
            guard let earlier = try? String(contentsOf: file, encoding: .utf8) else { return }
            try? (earlier + line + "\n").write(to: file, atomically: true, encoding: .utf8)
        #endif
    }
}
