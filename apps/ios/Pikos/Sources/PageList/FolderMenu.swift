import PikosCore
import SwiftUI

/// What can be done to a folder, in the Folders sheet and the view switcher.
///
/// A calendar's folder is offered Color alone: its name and existence are the calendar's.
struct FolderMenu: View {
    let folder: Folder
    /// Nil in the Folders sheet, where the name is a field to type in.
    var onRename: (() -> Void)?
    var afterDelete: () -> Void = {}

    @Environment(WorkspaceStore.self) private var store

    var body: some View {
        if let onRename, !folder.isExternalCalendar {
            Button(action: onRename) {
                Label("Rename", systemImage: "pencil")
            }
        }

        Menu {
            // A palette of real swatches, each still named for VoiceOver and for anyone who
            // cannot tell two of them apart.
            Picker(
                "Color",
                selection: Binding(
                    get: { folder.color ?? "" },
                    set: { value in Task { await store.setFolderColor(id: folder.id, to: value) } })
            ) {
                ForEach(store.paletteColors, id: \.value) { option in
                    Label(option.label, systemImage: "circle.fill")
                        .tint(Color(hex: option.value) ?? .textDisabled)
                        .tag(option.value)
                }
            }
            .pickerStyle(.palette)
            if folder.color != nil {
                Divider()
                Button("No color") {
                    Task { await store.setFolderColor(id: folder.id, to: nil) }
                }
            }
        } label: {
            Label("Color", systemImage: "paintpalette")
        }

        if !folder.isExternalCalendar {
            Divider()

            Button(role: .destructive) {
                Task {
                    await store.trashFolder(folder)
                    afterDelete()
                }
            } label: {
                Label("Delete", systemImage: "trash")
            }
        }
    }
}
