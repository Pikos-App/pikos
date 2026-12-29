import PikosEditorBridge
import SwiftUI

/// The words a search opened the page at, which match is current, and the way to the others.
struct FindBar: View {
    let result: EditorBridge.IncomingFindResultPayload
    let onStep: (_ back: Bool) -> Void
    let onClose: () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize

    private var place: String { String(localized: "\(result.current) of \(result.total)") }

    var body: some View {
        let layout =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))

        layout {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(result.words)
                    .foregroundStyle(.textPrimary)
                    .lineLimit(1)
                Text(place)
                    .monospacedDigit()
                    .foregroundStyle(.textTertiary)
                    .fixedSize()
            }
            .font(.pkUI)
            .padding(.leading, 12)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(String(localized: "Found “\(result.words)”"))
            .accessibilityValue(place)

            Spacer(minLength: 8)

            HStack(spacing: 0) {
                button("Previous match", systemImage: "chevron.up") { onStep(true) }
                    .disabled(result.total < 2)
                button("Next match", systemImage: "chevron.down") { onStep(false) }
                    .disabled(result.total < 2)
                button("Close find", systemImage: "xmark", action: onClose)
            }
            // Past this size a hold shows a button large, as on the formatting bar.
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
        .background(.surfaceSecondary)
        .overlay(alignment: .top) {
            Rectangle().fill(.borderSecondary).frame(height: 1)
        }
        .onChange(of: result.current, initial: true) {
            AccessibilityNotification.Announcement("\(result.words), \(place)").post()
        }
    }

    private func button(
        _ label: LocalizedStringKey, systemImage: String, action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .foregroundStyle(.textSecondary)
        .accessibilityLabel(label)
        .accessibilityShowsLargeContentViewer { Label(label, systemImage: systemImage) }
    }
}
