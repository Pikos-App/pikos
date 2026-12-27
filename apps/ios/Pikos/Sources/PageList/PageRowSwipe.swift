import PikosSupport
import SwiftUI

/// A page row's left swipe, the same buttons in the same order in every list, so a swipe learned in
/// one is right in the next. A page drops only what its calendar owns.
///
/// Tomorrow is first because a full swipe takes the first button, and Delete last so a full swipe
/// never reaches it. A calendar's page has only Delete, so it takes no full swipe.
struct PageRowSwipe: ViewModifier {
    let page: PageFacts
    @Binding var actions: PageActionState

    @Environment(WorkspaceStore.self) private var store

    func body(content: Content) -> some View {
        content.swipeActions(edge: .trailing, allowsFullSwipe: page.canSendToDay) {
            if page.canSendToDay {
                Button {
                    Task { await store.send(page, to: .tomorrow) }
                } label: {
                    Label(WhenChoice.tomorrow.label, systemImage: WhenChoice.tomorrow.systemImage)
                }
                .tint(.interactiveFill)
                Button {
                    actions.sheet = .schedule(page)
                } label: {
                    Label("When", systemImage: "calendar")
                }
                .tint(.interactiveFillNeutral)
                Button {
                    actions.sheet = .folder(page)
                } label: {
                    Label("Folder", systemImage: "folder")
                }
                .tint(.interactiveFillNeutral)
            }
            Button(role: .destructive) {
                actions.delete(page, in: store)
            } label: {
                Label("Delete", systemImage: "trash")
            }
            .tint(.swipeDestructive)
        }
    }
}
