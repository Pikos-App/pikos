import PikosSupport
import SwiftUI

/// What shows when the workspace can't be opened: why, a way to report it, and for a damaged one the
/// backups to go back to.
struct FailedOpenScreen: View {
    let failure: WorkspaceStore.OpenFailure

    @Environment(WorkspaceStore.self) private var store
    @Environment(ExportStore.self) private var exports
    @Environment(DeviceSync.self) private var deviceSync

    @State private var backupToRestore: WorkspaceFiles.Backup?
    @State private var isRestoring = false

    var body: some View {
        if failure.isDamaged {
            damaged.task { exports.refreshDataFacts() }
        } else {
            explanation
        }
    }

    @ViewBuilder
    private var damaged: some View {
        if exports.backups.isEmpty {
            explanation
        } else {
            List {
                Section {
                    summary.listRowBackground(Color.clear)
                }
                Section {
                    if isRestoring {
                        HStack {
                            ProgressView()
                            Text("Restoring…").foregroundStyle(.textSecondary)
                        }
                    } else {
                        ForEach(exports.backups) { backup in
                            Button {
                                backupToRestore = backup
                            } label: {
                                BackupLabel(backup: backup)
                            }
                        }
                    }
                } header: {
                    Text("Restore a backup").sectionLabelStyle()
                }
            }
            .alert("Restore this backup?", isPresented: isRestoreAsked, presenting: backupToRestore) { backup in
                Button("Restore") {
                    Task { await restore(backup) }
                }
                Button("Cancel", role: .cancel) {}
            } message: { backup in
                if DeviceSync.isAvailable {
                    Text(
                        "\(backup.name), \(backup.when). Your pages go back to how they were then. If you sync with iCloud, newer pages already there are kept. If sync is off afterwards, turn it on in Settings to get them back."
                    )
                } else {
                    Text("\(backup.name), \(backup.when). Your pages go back to how they were then.")
                }
            }
        }
    }

    /// `explanation` sized for the top of a list, where a `ContentUnavailableView` takes most of the
    /// screen and pushes the backups down it.
    private var summary: some View {
        VStack(spacing: 8) {
            Image(systemName: Self.symbol)
                .font(.largeTitle)
                .foregroundStyle(.textSecondary)
                .accessibilityHidden(true)
            Text(Self.title).font(.title2.bold())
            Text("\(failure.message) Restore a backup to get your pages back. If you're stuck, report a bug.")
                .foregroundStyle(.textSecondary)
                .textSelection(.enabled)
            reportLink
                .labelStyle(.titleAndIcon)
                .padding(.top, 8)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
    }

    private static let title = String(localized: "Pikos couldn't open its workspace")
    private static let symbol = "externaldrive.badge.exclamationmark"

    private var reportLink: some View {
        Link(destination: AboutSettings.bugReportURL) {
            Label("Report a bug", systemImage: "ladybug")
        }
    }

    private var explanation: some View {
        ContentUnavailableView {
            Label(Self.title, systemImage: Self.symbol)
        } description: {
            Text("\(failure.message) If you're stuck, report a bug.")
                .textSelection(.enabled)
        } actions: {
            reportLink
        }
    }

    private var isRestoreAsked: Binding<Bool> {
        Binding(get: { backupToRestore != nil }, set: { if !$0 { backupToRestore = nil } })
    }

    private func restore(_ backup: WorkspaceFiles.Backup) async {
        isRestoring = true
        defer { isRestoring = false }

        await store.restoreOverDamage(backup)
        await deviceSync.resume()
    }
}
