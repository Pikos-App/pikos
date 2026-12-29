import PikosCore
import SwiftUI

/// Connect a calendar account, or repair one whose password stopped working.
///
/// Connecting starts with a choice of iCloud or another CalDAV server, in the Mac's words.
struct CaldavAccountSheet: View {
    enum Mode {
        case connect
        case reconnect(SyncAccount)
    }

    let mode: Mode

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            switch mode {
            case .connect:
                providerPicker
            case .reconnect(let account):
                CaldavCredentialForm(kind: .reconnect(account), close: dismiss)
            }
        }
    }

    private var providerPicker: some View {
        Form {
            Section {
                NavigationLink {
                    CaldavCredentialForm(kind: .iCloud, close: dismiss)
                } label: {
                    providerRow("iCloud", detail: "Sign in with your Apple Account email and an app password", systemImage: "icloud")
                }
                NavigationLink {
                    CaldavCredentialForm(kind: .other, close: dismiss)
                } label: {
                    providerRow("Other calendar", detail: "Fastmail, Nextcloud or any CalDAV server", systemImage: "server.rack")
                }
            }
            .pikosFormRows()
        }
        .navigationTitle("Add account")
        .pikosFormStyle()
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { dismiss() }
                    .keyboardShortcut(.cancelAction)
            }
        }
    }

    private func providerRow(_ title: LocalizedStringKey, detail: LocalizedStringKey, systemImage: String) -> some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(detail)
                    .font(.footnote)
                    .foregroundStyle(.textSecondary)
            }
        } icon: {
            Image(systemName: systemImage)
        }
    }
}

/// The fields for one account. Reconnecting asks for the password alone, as
/// `CalendarSyncStore.reconnect` does, and the shared Rust names a new account.
///
/// Each choice in the picker gets a fresh form, so a password typed for iCloud is gone after
/// going back, and can't be sent to another server.
private struct CaldavCredentialForm: View {
    enum Kind {
        case iCloud
        case other
        case reconnect(SyncAccount)

        var isReconnect: Bool {
            if case .reconnect = self { return true }
            return false
        }
    }

    let kind: Kind
    /// The sheet's dismiss: this form's own would only pop back to the picker.
    let close: DismissAction

    @Environment(CalendarSyncStore.self) private var sync

    @State private var baseURL = ""
    @State private var username = ""
    @State private var password = ""
    @State private var isWorking = false
    @State private var isFinished = false
    @FocusState private var focus: Field?

    private enum Field { case url, username, password }

    private static let iCloudServer = "https://caldav.icloud.com"

    var body: some View {
        Form {
            Group {
                switch kind {
                case .reconnect(let account):
                    Section {
                        LabeledContent("Account", value: account.displayName)
                    } footer: {
                        Text("The server and username are already saved. Only the password changes.")
                    }
                case .iCloud:
                    Section {
                        TextField("Apple Account email", text: $username, prompt: .placeholder("Apple Account email"))
                            .keyboardType(.emailAddress)
                            .textContentType(.username)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .focused($focus, equals: .username)
                            .submitLabel(.next)
                            .onSubmit { focus = .password }
                    } footer: {
                        Text("Pikos reads your iCloud calendar and never changes it.")
                    }
                case .other:
                    serverSection
                }

                Section {
                    SecureField("App password", text: $password, prompt: .placeholder("App password"))
                        .textContentType(.password)
                        .focused($focus, equals: .password)
                        .submitLabel(.done)
                        .onSubmit { Task { await submit() } }
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        if case .iCloud = kind {
                            Text("Not your usual password. Make one at [account.apple.com](https://account.apple.com), under Sign-In and Security, then App-Specific Passwords.")
                        }
                        SlowWorkText(usual: "", work: workLine)
                    }
                }
            }
            .pikosFormRows()
        }
        .navigationTitle(title)
        .pikosFormStyle()
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(isWorking)
        .disabled(isWorking)
        .toolbar {
            if kind.isReconnect {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { close() }
                        .keyboardShortcut(.cancelAction)
                }
            }
            ToolbarItem(placement: .confirmationAction) {
                if isWorking {
                    ProgressView()
                } else {
                    Button(kind.isReconnect ? "Save" : "Connect") {
                        Task { await submit() }
                    }
                    .disabled(!isComplete)
                }
            }
        }
        .onAppear { focus = firstField }
        .interactiveDismissDisabled(isWorking)
        .syncProblemAlert(isHeld: isWorking || isFinished)
    }

    private var serverSection: some View {
        Section {
            // No autocapitalisation or autocorrect: a capitalised username is a failed login with no
            // visible cause.
            // Verbatim: a localized prompt is Markdown, which turns a URL into a system-blue link.
            TextField(text: $baseURL, prompt: .placeholder(Text(verbatim: "https://caldav.example.com"))) {
                Text("Server URL")
            }
                .keyboardType(.URL)
                .textContentType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .focused($focus, equals: .url)
                .submitLabel(.next)
                .onSubmit { focus = .username }

            TextField("Username", text: $username, prompt: .placeholder("Username"))
                .textContentType(.username)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .focused($focus, equals: .username)
                .submitLabel(.next)
                .onSubmit { focus = .password }
        } header: {
            Text("Server").sectionLabelStyle()
        } footer: {
            Text("Fastmail, Nextcloud and most self-hosted calendars speak CalDAV. Some require an app-specific password rather than your usual one.")
        }
    }

    private var title: LocalizedStringKey {
        switch kind {
        case .iCloud: "iCloud"
        case .other: "Other calendar"
        case .reconnect: "Reconnect"
        }
    }

    private var firstField: Field {
        switch kind {
        case .iCloud: .username
        case .other: .url
        case .reconnect: .password
        }
    }

    /// Reconnecting goes on to read the calendars once the password is accepted.
    private var workLine: String? {
        guard isWorking else { return nil }

        return sync.work == .readingEvents
            ? String(localized: "Connected. Still reading events…")
            : String(localized: "Still connecting to the server…")
    }

    private var isComplete: Bool {
        guard !password.isEmpty else { return false }

        switch kind {
        case .reconnect: return true
        case .iCloud: return !trimmed(username).isEmpty
        case .other: return !trimmed(baseURL).isEmpty && !trimmed(username).isEmpty
        }
    }

    private func trimmed(_ value: String) -> String {
        value.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Closes only on success: a failed connection keeps what was typed, since the next action
    /// is likely fixing one character.
    private func submit() async {
        guard isComplete, !isWorking else { return }
        isWorking = true
        defer { isWorking = false }

        let ok: Bool
        switch kind {
        case .iCloud:
            ok = await sync.connect(baseURL: Self.iCloudServer, username: username, password: password)
        case .other:
            ok = await sync.connect(baseURL: baseURL, username: username, password: password)
        case .reconnect(let account):
            ok = await sync.reconnect(accountID: account.id, password: password)
        }
        if ok {
            isFinished = true
            close()
        }
    }
}
