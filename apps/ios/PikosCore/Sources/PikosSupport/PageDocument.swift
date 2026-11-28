import Foundation

/// A page body as Tiptap JSON, read only as far as its top-level blocks.
public enum PageDocument {
    /// Whether the body holds nothing but empty paragraphs, which is what the editor reports for a
    /// document nobody has written in. A body that fails to parse is not blank, so it is kept.
    public static func isBlank(_ json: String) -> Bool {
        guard let blocks = topLevelBlocks(json) else { return false }

        return blocks.allSatisfy { block in
            let isParagraph = block["type"] as? String == "paragraph"
            let children = block["content"] as? [Any] ?? []
            return isParagraph && children.isEmpty
        }
    }

    /// `added`'s blocks after `base`'s, as one document. Nil when either fails to parse, since
    /// dropping one of them would lose writing.
    public static func appending(_ added: String, to base: String) -> String? {
        guard var root = root(base), let first = topLevelBlocks(base),
            let second = topLevelBlocks(added)
        else { return nil }

        root["content"] = (isBlank(base) ? [] : first) + second
        guard let data = try? JSONSerialization.data(withJSONObject: root) else { return nil }

        return String(data: data, encoding: .utf8)
    }

    private static func root(_ json: String) -> [String: Any]? {
        guard let data = json.data(using: .utf8) else { return nil }

        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    private static func topLevelBlocks(_ json: String) -> [[String: Any]]? {
        guard let root = root(json), root["type"] as? String == "doc" else { return nil }

        return (root["content"] as? [Any] ?? []).compactMap { $0 as? [String: Any] }
    }
}
