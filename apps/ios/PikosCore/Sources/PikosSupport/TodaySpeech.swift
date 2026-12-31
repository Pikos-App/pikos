import Foundation

/// What Siri reads out for "what's on my list today": titles and times, with what is overdue
/// after today's own pages.
public enum TodaySpeech {
    public struct Item: Equatable, Sendable {
        public let title: String
        /// "9:30am", or nil for a page with a day and no time.
        public let time: String?
        public let isOverdue: Bool

        public init(title: String, time: String?, isOverdue: Bool) {
            self.title = title
            self.time = time
            self.isOverdue = isOverdue
        }
    }

    /// Past `limit` pages the rest are counted rather than read: a spoken list longer than five
    /// stops being one anybody follows.
    public static func sentence(for items: [Item], limit: Int = 5) -> String {
        guard !items.isEmpty else { return "Nothing open in Today." }

        let today = items.filter { !$0.isOverdue }
        let overdue = items.filter(\.isOverdue)
        var sentences: [String] = []

        if !today.isEmpty {
            let lead = today.count == 1 ? "One page today" : "\(today.count) pages today"
            sentences.append(section(lead, today.map(spoken), limit: limit))
        }

        if !overdue.isEmpty {
            let lead = overdue.count == 1 ? "One overdue" : "\(overdue.count) overdue"
            sentences.append(section(lead, overdue.map(spoken), limit: max(0, limit - today.count)))
        }

        return sentences.joined(separator: " ")
    }

    /// An overdue page's time is left out: said without its day, it would sound like today's.
    private static func spoken(_ item: Item) -> String {
        let title = item.title.isEmpty ? "Untitled" : item.title
        guard let time = item.time, !item.isOverdue else { return title }

        return "\(title) at \(time)"
    }

    private static func section(_ lead: String, _ pages: [String], limit: Int) -> String {
        guard limit > 0 else { return "\(lead)." }

        var parts = Array(pages.prefix(limit))
        let rest = pages.count - parts.count
        if rest > 0 { parts.append("\(rest) more") }

        return "\(lead): \(joined(parts))."
    }

    private static func joined(_ parts: [String]) -> String {
        switch parts.count {
        case 0: return ""
        case 1: return parts[0]
        case 2: return "\(parts[0]) and \(parts[1])"
        default: return parts.dropLast().joined(separator: ", ") + ", and " + parts[parts.count - 1]
        }
    }
}
