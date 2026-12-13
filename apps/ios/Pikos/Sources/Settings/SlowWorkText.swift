import SwiftUI

/// A line that usually says one thing and, once work has run for a few seconds, says that the work
/// is still going. A quick job never changes it, so nothing flickers.
struct SlowWorkText: View {
    let usual: String
    /// What is still happening, or nil while nothing is.
    let work: String?

    @State private var isSlow = false

    private static let patience: Duration = .seconds(5)

    var body: some View {
        Text(shown)
            .task(id: work != nil) {
                isSlow = false
                guard work != nil else { return }

                do {
                    try await Task.sleep(for: Self.patience)
                } catch {
                    return
                }

                isSlow = true
                AccessibilityNotification.Announcement(shown).post()
            }
    }

    private var shown: String {
        isSlow ? work ?? usual : usual
    }
}
