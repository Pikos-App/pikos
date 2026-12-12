import Foundation

/// Something saved to Pikos from another app's share sheet, on its way to becoming a page.
public struct SharedItem: Codable, Equatable, Sendable {
    public var title: String
    public var link: URL?
    public var text: String

    public init(title: String, link: URL?, text: String) {
        self.title = title
        self.link = link
        self.text = text
    }

    /// What a share becomes. `caption` is the words the other app sent beside the attachments:
    /// Safari puts the page's title there, and an app sharing a selection often repeats it.
    public init(link: URL?, texts: [String], caption: String?) {
        let candidates = [caption ?? ""] + texts
        var parts: [String] = []
        for candidate in candidates {
            let part = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
            let isRepeat = parts.contains(part) || part == link?.absoluteString

            if !part.isEmpty && !isRepeat { parts.append(part) }
        }

        let whole = parts.joined(separator: "\n")
        let lines = whole.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: true)
        let firstLine = lines.first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
        let fitsTitle = firstLine.count <= Self.longestTitle

        self.link = link
        if firstLine.isEmpty {
            title = link.map { $0.host() ?? $0.absoluteString } ?? ""
            text = ""
        } else if fitsTitle {
            title = firstLine
            text = lines.count > 1 ? String(lines[1]).trimmingCharacters(in: .whitespacesAndNewlines) : ""
        } else {
            title = Self.shortened(firstLine)
            text = whole
        }
    }

    /// A first line longer than this is a paragraph, so the title is its opening words and the
    /// whole of it stays in the body.
    static let longestTitle = 100

    private static func shortened(_ line: String) -> String {
        let opening = line.prefix(longestTitle)
        let lastSpace = opening.lastIndex(of: " ") ?? opening.endIndex

        return opening[..<lastSpace] + "…"
    }

    public var isEmpty: Bool {
        link == nil && [title, text].allSatisfy { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    /// The page's body as Tiptap JSON: the link first, then a paragraph for each line of text.
    /// Nil for an item that is only a title.
    public var document: String? {
        var paragraphs: [[String: Any]] = []
        if let link {
            let mark: [String: Any] = ["type": "link", "attrs": ["href": link.absoluteString]]
            paragraphs.append(Self.paragraph(["type": "text", "text": link.absoluteString, "marks": [mark]]))
        }
        for line in text.split(whereSeparator: \.isNewline) {
            let isBlank = line.allSatisfy(\.isWhitespace)

            if !isBlank { paragraphs.append(Self.paragraph(["type": "text", "text": String(line)])) }
        }
        guard !paragraphs.isEmpty else { return nil }

        let root: [String: Any] = ["type": "doc", "content": paragraphs]
        guard let data = try? JSONSerialization.data(withJSONObject: root) else { return nil }

        return String(data: data, encoding: .utf8)
    }

    private static func paragraph(_ text: [String: Any]) -> [String: Any] {
        ["type": "paragraph", "content": [text]]
    }
}
