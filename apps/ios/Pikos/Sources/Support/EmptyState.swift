import SwiftUI

/// What an empty screen shows: a thin icon, one line saying so, and quieter lines under it. An
/// empty part of a screen says so in one line of text instead.
struct EmptyState<Detail: View>: View {
    private let message: String
    private let systemImage: String?
    private let detail: Detail

    init(_ message: String, systemImage: String? = nil, @ViewBuilder detail: () -> Detail) {
        self.message = message
        self.systemImage = systemImage
        self.detail = detail()
    }

    var body: some View {
        VStack(spacing: 12) {
            if let systemImage {
                Image(systemName: systemImage)
                    // access-ok: decoration, and growing it pushes the message down at the largest sizes.
                    .font(.system(size: 28, weight: .thin))
                    .foregroundStyle(.textTertiary)
                    .accessibilityHidden(true)
            }
            VStack(spacing: 4) {
                Text(message)
                    .font(.pkUI)
                    .foregroundStyle(.textSecondary)
                detail
                    .font(.footnote)
                    .foregroundStyle(.textTertiary)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: 300)
        }
        .padding(.horizontal, 32)
        .frame(maxWidth: .infinity)
    }
}
