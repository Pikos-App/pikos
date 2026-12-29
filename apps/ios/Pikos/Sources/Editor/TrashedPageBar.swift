import PikosCore
import SwiftUI

/// Says the open page is in the trash, usually because another device deleted it, and offers the
/// way back or out. It stays until one is chosen: a notice that timed out would leave a page that
/// no longer takes typing and doesn't say why.
struct TrashedPageBar: View {
    let pageId: String
    let onClose: () -> Void

    @Environment(WorkspaceStore.self) private var store
    @State private var restoringToCalendar: TrashedPage?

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
        .noticeGround()
        .restoreToCalendarQuestion($restoringToCalendar) { _ in restore() }
        .onAppear { AccessibilityNotification.Announcement(Self.message).post() }
    }

    private var label: some View {
        NoticeLabel(text: Self.message, systemImage: "trash")
    }

    private var buttons: some View {
        HStack(spacing: 20) {
            Button {
                Task { await askOrRestore() }
            } label: {
                Text("Restore").touchTargetLabel()
            }
            .touchTargetControl()
            Button(action: onClose) {
                Text("Close").touchTargetLabel()
            }
            .touchTargetControl()
        }
        .font(.system(.subheadline, weight: .semibold))
        .foregroundStyle(.textAction)
        .buttonStyle(.borderless)
        .frame(minHeight: 44)
    }

    private func askOrRestore() async {
        // Missing when the trash couldn't be read, which the store has already said.
        guard let page = await store.trashedPages()?.first(where: { $0.id == pageId }) else { return }

        if page.isSynced {
            restoringToCalendar = page
        } else {
            restore()
        }
    }

    private func restore() {
        Task { await store.restore(pageId: pageId) }
    }
}
