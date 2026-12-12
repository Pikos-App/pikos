import SwiftUI

/// Says the open page is in the trash, usually because another device deleted it, and offers the
/// way back or out. It stays until one is chosen: a notice that timed out would leave a page that
/// no longer takes typing and doesn't say why.
struct TrashedPageBar: View {
    let pageId: String
    let onClose: () -> Void

    @Environment(WorkspaceStore.self) private var store

    private static let message = String(localized: "This page is in the Trash.")

    var body: some View {
        // Side by side when it fits, stacked at large text.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 20) {
                label
                Spacer(minLength: 0)
                buttons
            }
            VStack(alignment: .leading, spacing: 4) {
                label
                buttons
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.statusDueSoon.opacity(0.14))
        .onAppear { AccessibilityNotification.Announcement(Self.message).post() }
    }

    private var label: some View {
        Label(Self.message, systemImage: "trash")
            .font(.pkBodySm)
            .foregroundStyle(.textPrimary)
    }

    private var buttons: some View {
        HStack(spacing: 20) {
            Button("Restore") { Task { await store.restore(pageId: pageId) } }
            Button("Close", action: onClose)
        }
        .font(.system(.subheadline, weight: .semibold))
        .foregroundStyle(.textAction)
        .buttonStyle(.borderless)
        .frame(minHeight: 44)
    }
}
