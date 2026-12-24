import PikosCore
import PikosSupport
import SwiftUI

/// The desktop's page info, as rows at the foot of the page menu: words, reading time, and when
/// the page was made and last changed.
struct PageInfoRows: View {
    let page: Page
    /// Nil until the editor has counted the page.
    let words: Int?

    /// The desktop's reading speed.
    private static let wordsPerMinute = 238.0

    var body: some View {
        Section("Page info") {
            if let words {
                Text(words == 1 ? String(localized: "1 word") : String(localized: "\(words) words"))
                Text(Self.readingTime(words))
            }
            Text("Created \(Self.relative(page.createdAt))")
            Text("Updated \(Self.relative(page.updatedAt))")
        }
    }

    /// Rounded rather than rounded up, as on the desktop, so a short note reads "< 1 min read".
    static func readingTime(_ words: Int) -> String {
        let minutes = Double(words) / wordsPerMinute
        guard minutes >= 1 else { return String(localized: "< 1 min read") }

        return String(localized: "\(Int(minutes.rounded())) min read")
    }

    private static func relative(_ stamp: String) -> String {
        guard let date = StorageTimestamp.utc(stamp) else { return stamp }

        return date.formatted(.relative(presentation: .named))
    }
}
