import PikosEditorBridge
import SwiftUI

extension View {
    /// The format bar's link button asks here for an address, on a view that stays put: the bar
    /// itself goes with the keyboard the moment the alert's field takes focus.
    func linkPrompt(
        isPresented: Binding<Bool>, selection: EditorSelection, controller: EditorController
    ) -> some View {
        modifier(LinkPrompt(isPresented: isPresented, selection: selection, controller: controller))
    }
}

private struct LinkPrompt: ViewModifier {
    @Binding var isPresented: Bool
    let selection: EditorSelection
    let controller: EditorController

    @State private var address = ""

    func body(content: Content) -> some View {
        let isOnLink = selection.marks.contains("link")

        content
            .onChange(of: isPresented) { _, shown in
                if shown { address = selection.linkHref }
            }
            .alert(isOnLink ? "Edit link" : "Add a link", isPresented: $isPresented) {
                TextField("Address", text: $address)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Cancel", role: .cancel) {}
                if isOnLink {
                    Button("Remove link", role: .destructive) { controller.setLink("") }
                }
                Button("Done") {
                    let trimmed = address.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !trimmed.isEmpty else { return }

                    controller.setLink(trimmed)
                }
            }
    }
}
