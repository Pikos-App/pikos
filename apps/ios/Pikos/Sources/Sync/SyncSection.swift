import PikosSync
import SwiftUI
import UIKit

/// The sync switch, its status line, and what the status line offers to do.
struct SyncSection: View {
    @Environment(DeviceSync.self) private var deviceSync
    @State private var copied = false

    var body: some View {
        Section {
            Toggle("Sync with iCloud", isOn: isOn)
            Text(deviceSync.line.text)
                .font(.footnote)
                .foregroundStyle(.textSecondary)
            if let label = deviceSync.line.action.label {
                Button(label) {
                    Task { await deviceSync.perform(deviceSync.line.action) }
                }
            }
            Button(copied ? "Copied" : "Copy sync report") {
                Task {
                    UIPasteboard.general.string = await deviceSync.report()
                    copied = true
                }
            }
            #if STAGING
                StagingSyncDiagnostics()
            #endif
        } header: {
            Text("iCloud").sectionLabelStyle()
        } footer: {
            VStack(alignment: .leading, spacing: 8) {
                Text("Keeps your pages the same on every device signed in to your iCloud account.")
                Text(
                    "Sync stays off until you turn it on. Apple can read what syncs unless Advanced Data Protection is on for your Apple ID. [How to turn on Advanced Data Protection](https://support.apple.com/en-us/108756)"
                )
            }
        }
    }

    private var isOn: Binding<Bool> {
        Binding(
            get: { deviceSync.isOn },
            set: { on in
                Task { on ? await deviceSync.turnOn() : await deviceSync.turnOff() }
            })
    }
}

extension SyncAction {
    var label: String? {
        switch self {
        case .none: nil
        case .useThisAccount: "Sync with this account"
        case .uploadAgain: "Upload this device's pages again"
        }
    }
}

/// Over the page list, since otherwise only Settings says sync has stopped.
struct NotSyncingBannerView: View {
    @Environment(DeviceSync.self) private var deviceSync

    var body: some View {
        if let line = deviceSync.notSyncingBanner.shown {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 6) {
                    Label("Pikos isn't syncing with iCloud. \(line.text)", systemImage: "exclamationmark.triangle")
                        .font(.pkBodySm)
                        .foregroundStyle(.textPrimary)
                    if let label = line.action.label {
                        Button(label) {
                            Task { await deviceSync.perform(line.action) }
                        }
                        .font(.pkBodySm)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    deviceSync.notSyncingBanner.hide()
                } label: {
                    Image(systemName: "xmark")
                }
                .accessibilityLabel("Hide until Pikos opens again")
                .foregroundStyle(.textSecondary)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 10)
            .background(Color.statusDueSoon.opacity(0.14))
        }
    }
}

#if STAGING
    /// What the staging build's sync is doing underneath, for dogfooding.
    private struct StagingSyncDiagnostics: View {
        @Environment(DeviceSync.self) private var deviceSync

        var body: some View {
            Text(deviceSync.zone)
                .font(.footnote)
                .textSelection(.enabled)
            Text(deviceSync.counts)
                .font(.footnote)
            Text(deviceSync.lastError)
                .font(.footnote)
                .textSelection(.enabled)
            NavigationLink("Sync log") { StagingSyncLog() }
            Button("Refetch everything on next launch") {
                UserDefaults.standard.set(true, forKey: DeviceSync.refetchKey)
            }
        }
    }
#endif
