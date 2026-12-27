import SwiftUI

/// What an empty screen shows: a thin icon, one line saying so, and quieter lines under it. An
/// empty part of a screen says so in one line of text instead.
struct EmptyState<Detail: View>: View {
    private let message: String
    private let systemImage: String?
    private let turnsIn: Bool
    private let detail: Detail

    /// `turnsIn` turns the symbol into place once, as the screen appears.
    init(_ message: String, systemImage: String? = nil, turnsIn: Bool = false, @ViewBuilder detail: () -> Detail) {
        self.message = message
        self.systemImage = systemImage
        self.turnsIn = turnsIn
        self.detail = detail()
    }

    var body: some View {
        VStack(spacing: 12) {
            if let systemImage {
                Image(systemName: systemImage)
                    // access-ok: decoration, and growing it pushes the message down at the largest sizes.
                    .font(.system(size: 28, weight: .thin))
                    .foregroundStyle(.textTertiary)
                    .modifier(TurnsIn(isOn: turnsIn))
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

private struct TurnsIn: ViewModifier {
    let isOn: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isTurned = false

    func body(content: Content) -> some View {
        content
            .rotationEffect(.degrees(isTurned ? -45 : 0))
            .scaleEffect(isTurned ? 0.8 : 1)
            .opacity(isTurned ? 0.4 : 1)
            .onAppear {
                guard isOn && !reduceMotion else { return }

                isTurned = true
                withAnimation(.desktopSlow) { isTurned = false }
                FeedbackRecord.note("sun", in: .moved)
            }
    }
}
