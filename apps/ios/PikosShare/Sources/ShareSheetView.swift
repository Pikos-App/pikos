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
    /// Set once the item is left for the app: the sheet takes a moment to close, and a second tap
    /// meanwhile would leave it twice.
    @State private var isSaved = false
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
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(.surfaceElevated)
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
                        .disabled(!canSave)
                }
            }
        }
        .tint(.textAction)
        .task { await read() }
        .alert(
            failure?.title ?? "",
            isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } }),
            actions: { Button("OK", role: .cancel) {} },
            message: { Text(failure?.message ?? "") }
        )
    }

    private var form: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                TextField(
                    "Untitled", text: title.returnSubmits { isTitleFocused = false },
                    prompt: .placeholder("Untitled"), axis: .vertical
                )
                .font(.body)
                .foregroundStyle(.textPrimary)
                .focused($isTitleFocused)
                .submitLabel(.done)
                .accessibilityLabel("Title")

                if leavesSomethingOut {
                    Label(
                        "Some of what you shared won’t be saved. Pikos takes links and text from here.",
                        systemImage: "exclamationmark.circle"
                    )
                    .font(.pkBodySm)
                    .foregroundStyle(.textPrimary)
                }

                if let link = item?.link {
                    Text(link.absoluteString)
                        .font(.pkBody)
                        .foregroundStyle(.textSecondary)
                        .lineLimit(2)
                        .accessibilityLabel("Link to \(link.host() ?? link.absoluteString)")
                }

                if let text = item?.text, !text.isEmpty {
                    Text(text)
                        .font(.pkBody)
                        .foregroundStyle(.textSecondary)
                        .lineLimit(8)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 4)
            .padding(.bottom, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if item?.isEmpty == false { footer }
        }
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 0) {
            Rectangle().fill(.borderSecondary).frame(height: 1)

            Text("It’ll be in your Inbox when you open Pikos.")
                .font(.pkUISm)
                .foregroundStyle(.textTertiary)
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
        }
        .background(.surfaceElevated)
    }

    private var title: Binding<String> {
        Binding(get: { item?.title ?? "" }, set: { item?.title = $0 })
    }

    private var canSave: Bool {
        guard let item else { return false }

        return !item.isEmpty && !isSaved
    }

    private func read() async {
        do {
            let content = try await load()
            leavesSomethingOut = content.leavesSomethingOut
            item = content.item
            WaitRecord.note("open Save to Pikos \(Int((ContinuousClock.now - asked) / .milliseconds(1)))")
        } catch {
            leavesSomethingOut = true
            item = SharedItem(title: "", link: nil, text: "")
            fail("read what was shared", error, advice: "Nothing was saved. Go back and share it again.")
        }
    }

    private func save() {
        guard let item, canSave else { return }

        do {
            try SharedInbox.save(item)
            isSaved = true
            onSaved()
        } catch {
            fail("save to Pikos", error, advice: "Nothing was saved. Try again, or copy it into Pikos yourself.")
        }
    }

    /// `advice` stands in for the system's own message, which here names Pikos's files or a data type.
    private func fail(_ doing: String, _ error: Error, advice: String) {
        let message = FailureText.isOutOfSpace(error) ? FailureText.message(error) : advice
        failure = FailureNotice(title: "Couldn’t \(doing)", message: message)
        Self.log.error(
            "couldn't \(doing, privacy: .public): \(FailureText.kind(error), privacy: .public): \(FailureText.detail(error), privacy: .private)"
        )
    }
}
