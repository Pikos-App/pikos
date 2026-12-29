import OSLog
import PikosSupport
import SwiftUI

struct ShareSheetView: View {
    let asked: ContinuousClock.Instant
    let load: () async throws -> SharedContent
    let onSaved: () -> Void
    let onCancel: () -> Void

    @State private var item: SharedItem?
    @State private var leavesSomethingOut = false
    @State private var failure: FailureNotice?
    @FocusState private var isTitleFocused: Bool

    private static let log = Logger(subsystem: "app.pikos", category: "share")

    var body: some View {
        NavigationStack {
            Group {
                if item == nil {
                    ProgressView()
                } else {
                    form
                }
            }
            .navigationTitle("Save to Pikos")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: onCancel)
                        .keyboardShortcut(.cancelAction)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save)
                        .keyboardShortcut(.return, modifiers: .command)
                        .disabled(item?.isEmpty ?? true)
                }
            }
        }
        .tint(Color(PikosToken.textAction))
        .task { await read() }
        .alert(
            failure?.title ?? "",
            isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } }),
            actions: { Button("OK", role: .cancel) {} },
            message: { Text(failure?.message ?? "") }
        )
    }

    private var form: some View {
        Form {
            Section {
                TextField(
                    "Title", text: title.returnSubmits { isTitleFocused = false },
                    prompt: .placeholder("Title"), axis: .vertical
                )
                .font(.headline)
                .focused($isTitleFocused)
                .submitLabel(.done)
                if let link = item?.link {
                    Text(link.absoluteString)
                        .lineLimit(2)
                        .foregroundStyle(.secondary)
                }
                if let text = item?.text, !text.isEmpty {
                    Text(text)
                        .lineLimit(8)
                        .foregroundStyle(.secondary)
                }
            } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    Text("It’ll be in your Inbox when you next open Pikos.")
                    if leavesSomethingOut {
                        Text("Pikos saves links and text from here. The rest of what you shared won’t be saved.")
                    }
                }
            }
        }
    }

    private var title: Binding<String> {
        Binding(get: { item?.title ?? "" }, set: { item?.title = $0 })
    }

    private func read() async {
        do {
            let content = try await load()
            leavesSomethingOut = content.leavesSomethingOut
            item = content.item
            WaitRecord.note("open Save to Pikos \(Int((ContinuousClock.now - asked) / .milliseconds(1)))")
        } catch {
            item = SharedItem(title: "", link: nil, text: "")
            fail("read what was shared", error)
        }
    }

    private func save() {
        guard let item else { return }

        do {
            try SharedInbox.save(item)
            onSaved()
        } catch {
            fail("save to Pikos", error)
        }
    }

    private func fail(_ doing: String, _ error: Error) {
        failure = FailureNotice(doing: doing, error: error)
        Self.log.error(
            "couldn't \(doing, privacy: .public): \(FailureText.kind(error), privacy: .public): \(FailureText.detail(error), privacy: .private)"
        )
    }
}
