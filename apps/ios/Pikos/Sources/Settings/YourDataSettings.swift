import PikosSupport
import PikosSync
import SwiftUI

/// The promise, made checkable, and the ways to take the data elsewhere or wipe it.
///
/// The marketing site says the data is a file on your device. On a
/// desktop that is something a person can go and look at; on a phone the
/// container is hidden, and the claim has to be taken on faith. The first
/// section is the faith made visible: how big the file is, and a button
/// that puts a copy of it where the Files app shows it.
///
/// Above Export rather than folded into it, because it answers a
/// different question. Export is "get this into another app"; the backup is
/// "where is my data, and can I hold a copy of it".
struct YourDataSettings: View {
    /// Closes the whole settings sheet, not just this page, once everything is deleted.
    let closeSettings: () -> Void

    @Environment(WorkspaceStore.self) private var store
    @Environment(CalendarSyncStore.self) private var sync
    @Environment(ExportStore.self) private var exports
    @Environment(DeviceSync.self) private var deviceSync
    @Environment(SettingsStore.self) private var settings

    @State private var isDeleteConfirmed = false
    @State private var typedDeleteWord = ""
    @State private var isDeleting = false
    @State private var includeSyncedInExport = false
    @State private var backupToRestore: WorkspaceFiles.Backup?
    @State private var typedRestoreWord = ""
    @State private var isRestoring = false

    var body: some View {
        SettingsPage(title: "Your data") {
            backupSection
            restoreSection
            exportSection
            if DeviceSync.isAvailable {
                importSection
            }
            deleteSection
        }
        .task { exports.refreshDataFacts() }
        .onDisappear { exports.shortfall = nil }
        .task { await deviceSync.refreshLine() }
        .sheet(item: exportReady, onDismiss: exports.removeExport) { ready in
            ShareSheet(url: ready.url) { exports.ready = nil }
        }
        .alert(
            "Export failed", isPresented: exportFailed,
            actions: { Button("OK", role: .cancel) { exports.errorMessage = nil } },
            message: { Text(exports.errorMessage ?? "") })
    }

    private var backupSection: some View {
        Section {
            LabeledContent("On this device") {
                if let size = exports.workspaceSize {
                    Text(size, format: .byteCount(style: .file))
                } else {
                    Text("—")
                }
            }
            Button {
                Task { await exports.backUpToFiles() }
            } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Back up to Files").foregroundStyle(.textPrimary)
                        Text(lastBackupLabel)
                            .font(.caption)
                            .foregroundStyle(.textSecondary)
                    }
                    Spacer()
                    if exports.isBackingUp {
                        ProgressView()
                    }
                }
            }
            .disabledFormButton(exports.isBackingUp)
        } footer: {
            Text(
                "Your pages, folders and images are stored on this device. A backup copies all of them into Pikos › Backups in the Files app, where you can keep it, move it or send it anywhere. Nothing leaves the phone unless you move it."
            )
        }
    }

    /// Listed here rather than picked in Files, so a backup is one the phone made.
    @ViewBuilder
    private var restoreSection: some View {
        if !exports.backups.isEmpty {
            Section {
                if isRestoring {
                    HStack {
                        ProgressView()
                        Text("Restoring…").foregroundStyle(.textSecondary)
                    }
                } else {
                    ForEach(exports.backups) { backup in
                        Button {
                            typedRestoreWord = ""
                            backupToRestore = backup
                        } label: {
                            BackupLabel(backup: backup)
                        }
                        .disabledFormButton(deviceSync.unsentGuard.isWaiting)
                    }
                }
            } header: {
                Text("Restore a backup").sectionLabelStyle()
            } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Replaces everything on this phone with the backup. What’s here now is backed up first, so you can come straight back.")
                    if let waiting = waitingText(then: String(localized: "restore")) {
                        WaitingNotice(text: waiting)
                    }
                }
            }
            .alert(
                "Restore this backup?", isPresented: isRestoreAsked,
                presenting: backupToRestore
            ) { backup in
                TextField(Self.restoreWord, text: $typedRestoreWord)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Restore") {
                    Task { await restore(backup) }
                }
                .disabled(!isRestoreWordTyped)
                Button("Cancel", role: .cancel) {}
            } message: { backup in
                if let loss = lossText(doing: String(localized: "Restore")) {
                    Text("\(loss) \(backup.name), \(backup.when). Type \(Self.restoreWord) to confirm.")
                } else if deviceSync.isOn {
                    Text(
                        "\(backup.name), \(backup.when). Type \(Self.restoreWord) to confirm. The backup replaces your pages on every device that syncs with iCloud, not just this phone."
                    )
                } else {
                    Text("\(backup.name), \(backup.when). Type \(Self.restoreWord) to confirm.")
                }
            }
        }
    }

    private static let restoreWord = "restore"

    private var isRestoreWordTyped: Bool {
        typedRestoreWord.trimmingCharacters(in: .whitespaces).lowercased() == Self.restoreWord
    }

    private var isRestoreAsked: Binding<Bool> {
        Binding(get: { backupToRestore != nil }, set: { if !$0 { backupToRestore = nil } })
    }

    /// Sync stays on through a restore: stopped only while the file is swapped, then
    /// resumed from the restored workspace, which sends the backup to the other devices.
    private func restore(_ backup: WorkspaceFiles.Backup) async {
        await deviceSync.refreshLine()
        guard !deviceSync.unsentGuard.isWaiting else { return }

        isRestoring = true
        defer { isRestoring = false }

        guard await exports.backUpToFiles() else { return }

        await deviceSync.stopForRestore()
        let isRestored = await store.restore(backup)
        await deviceSync.resume()
        exports.refreshDataFacts()
        // A workspace that can't open says so on the screen under Settings.
        let isUnchanged = !isRestored && store.openFailure == nil
        guard !isUnchanged else { return }

        closeSettings()
    }

    /// "Last backup Today at 9:41" or "Never backed up".
    ///
    /// The date is relative through the same wording the list uses for a
    /// schedule, so a backup taken this morning says "Today" and not a date
    /// the reader has to compare with the clock.
    private var lastBackupLabel: String {
        guard let date = exports.lastBackup else { return String(localized: "Never backed up") }
        return String(localized: "Last backup \(BackupLabel.when(date))")
    }

    /// Three formats, each saying what it is for before it is tapped.
    ///
    /// They are not interchangeable, and the difference only becomes visible
    /// once the file is somewhere else: a CSV that imports back, a Markdown
    /// tree that opens anywhere, and a calendar file.
    @ViewBuilder
    private var exportSection: some View {
        Section {
            // The whole-workspace file is Back up to Files, above: one backup, in one place.
            ForEach(ExportStore.Format.allCases.filter { $0 != .backup }) { format in
                Button {
                    Task { await exports.export(format, includeSynced: includeSyncedInExport) }
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(format.title).foregroundStyle(.textPrimary)
                            SlowWorkText(
                                usual: format.detail,
                                work: exports.isExporting == format
                                    ? String(localized: "Still writing your pages to a file…") : nil)
                                .font(.caption)
                                .foregroundStyle(.textSecondary)
                            if format == .markdown, let shortfall = exports.shortfall {
                                NoticeLabel(text: shortfall).padding(.top, 4)
                            }
                        }
                        Spacer()
                        if exports.isExporting == format {
                            ProgressView()
                        }
                    }
                }
                .disabledFormButton(exports.isExporting != nil)
            }

            // Only when there is a calendar to include. Without one the toggle
            // is a question about something the reader does not have.
            if hasCalendars {
                Toggle("Include synced calendar events", isOn: $includeSyncedInExport)
                    .tint(.interactiveFill)
            }
        } header: {
            Text("Export").sectionLabelStyle()
        } footer: {
            if hasCalendars {
                Text(
                    "Off by default: events mirrored from a calendar are that calendar’s copy, and your calendar app already has them."
                )
            }
        }
    }

    /// There's no import on the phone (PKOS-0172), so someone leaving another app is told where it
    /// is. Only in a build with iCloud sync, the one way imported pages reach the phone.
    private var importSection: some View {
        Section {
            Text("Coming from Obsidian, TickTick or Todoist? Import your notes and tasks with Pikos for Mac, which is free. With iCloud sync on, they arrive here.")
                .foregroundStyle(.textSecondary)
            Link(destination: URL(string: "https://pikos.app")!) {
                Text(verbatim: "pikos.app").foregroundStyle(.textAction)
            }
        } header: {
            Text("Import").sectionLabelStyle()
        }
    }

    private var deleteSection: some View {
        Section {
            if isDeleting {
                HStack {
                    ProgressView()
                    Text("Deleting…").foregroundStyle(.textSecondary)
                }
            } else {
                Button("Delete all data", role: .destructive) {
                    typedDeleteWord = ""
                    isDeleteConfirmed = true
                }
                .disabled(deviceSync.unsentGuard.isWaiting)
                .alert("Delete everything on this device?", isPresented: $isDeleteConfirmed) {
                    TextField(Self.deleteWord, text: $typedDeleteWord)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("Delete all data", role: .destructive) {
                        Task { await deleteEverything() }
                    }
                    .disabled(!isDeleteWordTyped)
                    Button("Cancel", role: .cancel) {}
                } message: {
                    if let loss = lossText(doing: String(localized: "Delete")) {
                        Text(
                            "\(loss) Type \(Self.deleteWord) to confirm. The copy in iCloud stays, and iCloud sync turns off on this device until you turn it on again."
                        )
                    } else if deviceSync.isOn {
                        Text(
                            "Type \(Self.deleteWord) to confirm. The copy in iCloud stays, and iCloud sync turns off on this device until you turn it on again."
                        )
                    } else {
                        Text("Type \(Self.deleteWord) to confirm.")
                    }
                }
            }
        } footer: {
            VStack(alignment: .leading, spacing: 8) {
                Text(
                    "Deletes every page, image, folder, tag, setting and calendar connection on this device for good. Backups you saved to Files stay, so back up first if you want a copy."
                )
                if let waiting = waitingText(then: String(localized: "delete")) {
                    WaitingNotice(text: waiting)
                }
            }
        }
    }

    /// Why the actions are off while sync has changes on the way, or nil when it hasn't.
    private func waitingText(then action: String) -> String? {
        guard case .sending(let count) = deviceSync.unsentGuard else { return nil }

        switch count {
        case 0:
            return String(localized: "Getting changes from iCloud. You can \(action) once they’re here.")
        case 1:
            return String(
                localized:
                    "Sending 1 change to iCloud. You can \(action) once it’s gone, so your other devices get it first.")
        default:
            return String(
                localized:
                    "Sending \(count.formatted()) changes to iCloud. You can \(action) once they’ve gone, so your other devices get them first."
            )
        }
    }

    /// What going ahead costs while sync is stuck, or nil when it isn't.
    private func lossText(doing action: String) -> String? {
        guard case .stuck(let count) = deviceSync.unsentGuard else { return nil }

        return count == 1
            ? String(localized: "1 change hasn’t reached iCloud yet. \(action) now and your other devices never get it.")
            : String(
                localized:
                    "\(count.formatted()) changes haven’t reached iCloud yet. \(action) now and your other devices never get them."
            )
    }

    /// Typed, as on the Mac, so one stray tap can't wipe the phone.
    private static let deleteWord = "delete"

    private var isDeleteWordTyped: Bool {
        typedDeleteWord.trimmingCharacters(in: .whitespaces).lowercased() == Self.deleteWord
    }

    private var hasCalendars: Bool {
        sync.accounts.contains { !$0.calendars.isEmpty }
    }

    private var exportReady: Binding<ExportStore.Ready?> {
        Binding(get: { exports.ready }, set: { exports.ready = $0 })
    }

    private var exportFailed: Binding<Bool> {
        Binding(get: { exports.errorMessage != nil }, set: { if !$0 { exports.errorMessage = nil } })
    }

    private func deleteEverything() async {
        await deviceSync.refreshLine()
        guard !deviceSync.unsentGuard.isWaiting else { return }

        isDeleting = true
        defer { isDeleting = false }
        let wasSyncOn = deviceSync.isOn
        // First, so a fetch can't pour the other devices' pages back into the emptied workspace.
        await deviceSync.turnOff()
        guard await store.deleteAllData() else {
            if wasSyncOn { await deviceSync.turnOn() }
            return
        }
        settings.resetAll()
        settings.inboxHasHeld = false
        // The home screen's search must forget the titles too: a phone wiped
        // of its notes that keeps offering them from Spotlight has not been
        // wiped.
        do {
            try await SpotlightIndexer.clear()
        } catch {
            store.failure = FailureNotice(doing: "remove your pages from the home screen’s search", error: error)
        }
        closeSettings()
    }
}

/// Why a restore or a delete is off, under the button it holds back.
private struct WaitingNotice: View {
    let text: String

    var body: some View {
        NoticeLabel(text: text)
            // A form's footer can offer less height than the words need, which cuts them short.
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .noticeGround(in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
}
