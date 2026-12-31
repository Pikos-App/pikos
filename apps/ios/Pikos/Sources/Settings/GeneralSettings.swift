import PikosSupport
import SwiftUI

struct GeneralSettings: View {
    @Environment(SettingsStore.self) private var settings
    @Environment(WorkspaceStore.self) private var store

    var body: some View {
        @Bindable var settings = settings

        SettingsPage(title: "General") {
            Section {
                Picker("Theme", selection: $settings.theme) {
                    ForEach(Preferences.Theme.allCases, id: \.self) { theme in
                        Text(theme.label).tag(theme)
                    }
                }
                Picker("List density", selection: $settings.listDensity) {
                    ForEach(Preferences.ListDensity.allCases, id: \.self) { density in
                        Text(density.label).tag(density)
                    }
                }
            }

            Section {
                SettingsPicker(
                    title: "Default folder", selection: $settings.defaultFolderID, shownValue: defaultFolderName
                ) {
                    Text("Inbox").tag(String?.none)
                    ForEach(store.fileableFolders, id: \.id) { folder in
                        Text(folder.name).tag(String?.some(folder.id))
                    }
                }
            } footer: {
                Text(defaultFolderFooter)
            }
        }
    }

    private var defaultFolderName: String {
        store.fileableFolders.first { $0.id == settings.defaultFolderID }?.name ?? String(localized: "Inbox")
    }

    /// Says out loud when the stored folder no longer exists.
    ///
    /// The id outlives the folder — deleting one does not reach into settings
    /// to clear it — so the picker falls back to showing Inbox. Without this
    /// sentence that looks like the preference silently reset itself, which is
    /// the one reading that would send somebody looking for a bug.
    private var defaultFolderFooter: String {
        let base = String(localized: "Where a new page goes when you make it outside a folder or the Inbox, such as from Today.")
        guard let id = settings.defaultFolderID,
            !store.fileableFolders.contains(where: { $0.id == id })
        else { return base }
        return base + " " + String(localized: "The folder this was set to no longer exists, so new pages go to the Inbox.")
    }
}
