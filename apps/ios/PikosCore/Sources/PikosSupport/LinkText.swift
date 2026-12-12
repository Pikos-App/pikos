import Foundation

public enum LinkText {
    /// A link's scheme and first segment, for a log line that can be public. The rest can quote what
    /// the person wrote, as a quick-add link's `text` does.
    public static func shape(_ url: URL) -> String {
        let first = url.host() ?? url.pathComponents.first { $0 != "/" }

        return "\(url.scheme ?? "")://\(first ?? "")"
    }
}
