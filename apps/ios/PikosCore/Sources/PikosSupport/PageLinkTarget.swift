import Foundation
import PikosCore

/// A page offered while a link to another page is being typed.
public struct PageLinkTarget: Identifiable, Equatable, Sendable {
    /// How many the list offers, as on the Mac.
    public static let limit = 8

    public let id: String
    public let title: String
    /// The folder, date, priority and tags that tell apart two pages of one title (PKOS-0220). Empty
    /// when the page has none.
    public let detail: String

    public init(id: String, title: String, detail: [String?]) {
        self.id = id
        self.title = title
        self.detail = detail.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// The search hits a link can go to: pages matched by title, never the page being written.
    public static func linkable(_ hits: [SearchHit], from openPageId: String?) -> [SearchHit] {
        let named = hits.filter { hit in
            let matchesTitle = hit.matchSource == "title" || hit.matchSource == "both"
            return matchesTitle && hit.pageId != openPageId
        }

        return Array(named.prefix(limit))
    }
}
