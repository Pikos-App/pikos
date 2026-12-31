import Foundation

/// What Siri says a search for open pages found.
public enum SearchSpeech {
    /// `onlyClosest` is the search's own: more pages may match than the `count` it returned.
    public static func sentence(for query: String, count: Int, onlyClosest: Bool) -> String {
        if count == 0 { return "No open pages found for “\(query)”." }
        if onlyClosest { return "Only the closest matches are shown. Add a word to find others." }

        return "Found \(count) \(count == 1 ? "page" : "pages")."
    }
}
