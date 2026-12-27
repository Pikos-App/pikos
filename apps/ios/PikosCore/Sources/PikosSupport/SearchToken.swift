import SwiftUI

/// One operator as a chip: what the field shows, and what the workspace is sent.
public struct SearchToken: Identifiable, Hashable {
    public let operatorName: String
    public let value: String
    public let label: String
    public let systemImage: String
    public let dot: Color?

    public init(operatorName: String, value: String, label: String, systemImage: String, dot: Color? = nil) {
        self.operatorName = operatorName
        self.value = value
        self.label = label
        self.systemImage = systemImage
        self.dot = dot
    }

    public var id: String { query }

    /// Quoted, so the grammar reads a name past its first space. It has no way to escape a quote, so
    /// a name holding one is sent by its first word.
    public var query: String {
        let canBeQuoted = !value.contains("\"")
        let firstWord = value.split(separator: " ").first.map(String.init) ?? value

        return canBeQuoted ? "\(operatorName):\"\(value)\"" : "\(operatorName):\(firstWord)"
    }

    public static let fixed: [SearchToken] = [
        SearchToken(operatorName: "is", value: "open", label: String(localized: "Open"), systemImage: "circle"),
        SearchToken(operatorName: "is", value: "done", label: String(localized: "Completed"), systemImage: TaskSymbol.done),
        SearchToken(operatorName: "is", value: "skipped", label: String(localized: "Skipped"), systemImage: TaskSymbol.skipped),
        SearchToken(operatorName: "is", value: "scheduled", label: String(localized: "Scheduled"), systemImage: "calendar"),
        SearchToken(operatorName: "due", value: "today", label: String(localized: "Due today"), systemImage: "sun.max"),
        SearchToken(operatorName: "due", value: "week", label: String(localized: "Next 7 days"), systemImage: "calendar.badge.clock"),
        SearchToken(operatorName: "priority", value: "urgent", label: String(localized: "Urgent"), systemImage: "flag"),
        SearchToken(operatorName: "priority", value: "high", label: String(localized: "High priority"), systemImage: "flag"),
    ]

    public static func tag(_ tag: String) -> SearchToken {
        SearchToken(operatorName: "tag", value: tag, label: tag, systemImage: "number")
    }

    /// The tokens offered for the word being typed, leaving out those already in the field.
    public static func completions(
        for word: String, from offered: [SearchToken], without chosen: [SearchToken]
    ) -> [SearchToken] {
        let lower = word.lowercased()
        let value = lower.split(separator: ":", maxSplits: 1).last.map(String.init) ?? lower
        let operatorName = lower.contains(":") ? String(lower.split(separator: ":").first ?? "") : nil

        return offered.filter { token in
            guard !chosen.contains(token) else { return false }
            if let operatorName {
                return token.operatorName == operatorName
                    && (value.isEmpty || token.label.lowercased().contains(value))
            }
            return token.label.lowercased().contains(lower) || token.operatorName.hasPrefix(lower)
        }
        .prefix(12)
        .map { $0 }
    }
}
