import PikosEditorBridge
import SwiftUI
import UIKit

enum MenuCommand {
    case newPage
    case closePage
    case settings
    case search
    case back
}

/// The iPad's menus, and the list iPadOS shows while ⌘ is held. Names, keys and menus are the Mac
/// app's own, from its `menu.rs`.
struct MenuCommands: Commands {
    let route: Route
    @FocusedValue(\.writingEditor) private var writingEditor

    var body: some Commands {
        CommandGroup(replacing: .appSettings) {
            Button("Settings…") { route.menuCommand = .settings }
                .keyboardShortcut(",")
        }
        CommandGroup(replacing: .newItem) {
            Button("New Page") { route.menuCommand = .newPage }
                .keyboardShortcut("n")
            Button("Close Page") { route.menuCommand = .closePage }
                .keyboardShortcut("w")
                .disabled(route.openPageId == nil)
        }
        CommandGroup(before: .toolbar) {
            Button("Search…") { route.menuCommand = .search }
                .keyboardShortcut("k")
            Button("Back") { route.menuCommand = .back }
                .keyboardShortcut("[")
                .disabled(route.path.isEmpty)
        }
        CommandMenu("Format") {
            Group {
                Button("Bold") { writingEditor?.toggleMark(.bold) }
                    .keyboardShortcut("b")
                Button("Italic") { writingEditor?.toggleMark(.italic) }
                    .keyboardShortcut("i")
                Button("Underline") { writingEditor?.toggleMark(.underline) }
                    .keyboardShortcut("u")
                Button("Strikethrough") { writingEditor?.toggleMark(.strike) }
                    .keyboardShortcut("s", modifiers: [.command, .shift])
                Button("Inline Code") { writingEditor?.toggleMark(.code) }
                    .keyboardShortcut("e")
            }
            .disabled(writingEditor == nil)
        }
    }
}

extension FocusedValues {
    /// The editor being typed in, a page's or quick add's, for the Format menu to act on.
    @Entry var writingEditor: EditorController?
}

extension UIApplication {
    /// Whether a sheet or alert is up, whichever screen put it there. Menu keys still arrive under
    /// one, where what they open would be out of sight. A popover doesn't count: a tip is one, and
    /// would hold every key until it was dismissed.
    var isShowingModal: Bool {
        let windows = connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)

        return windows.contains { window in
            guard let presented = window.rootViewController?.presentedViewController else { return false }
            return presented.modalPresentationStyle != .popover
        }
    }
}
