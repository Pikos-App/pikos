import PikosSupport
import SwiftUI

/// The words of a warning and its icon, as the desktop's `NOTICE_TONES` draws them: the icon in the
/// status colour, the words in ordinary ink. Drawn on `noticeGround`.
struct NoticeLabel: View {
    let text: String
    var systemImage = "exclamationmark.triangle"

    var body: some View {
        Label {
            Text(text).foregroundStyle(.textPrimary)
        } icon: {
            Image(systemName: systemImage).foregroundStyle(.statusDueSoon)
        }
        .font(.pkBodySm)
    }
}

extension View {
    /// The desktop's soft amber tint, with no border.
    func noticeGround(in shape: some Shape = Rectangle()) -> some View {
        self.background(Color.statusDueSoon.opacity(0.11), in: shape)
    }
}
