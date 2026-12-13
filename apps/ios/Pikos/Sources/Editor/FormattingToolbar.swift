import PikosEditorBridge
import SwiftUI

/// The formatting controls above the keyboard.
///
/// Active states come from the editor's `selectionChanged` messages, which it reports on focus as
/// well as movement so the bar is right the moment the user taps in. Taps go back through
/// `EditorController`. The bar holds what a phone reaches for while typing and the rest is under
/// "Aa", as in Notes: all fourteen in a row was 616 points on a 390-point screen. Its eight
/// buttons sit edge to edge so the row fits a 375-point screen. The last control puts the
/// keyboard away, since a webview's keyboard has no "Done" and the text surface fills the screen.
struct FormattingToolbar: View {
    let selection: EditorSelection
    let controller: EditorController
    /// Open the photo picker. The editor inserts what the host writes; see
    /// `EditorScreen.insert(photo:)`.
    let onInsertImage: () -> Void
    /// Ask for a link's address, with `linkPrompt` on a view that outlives the keyboard.
    let onEditLink: () -> Void
    let onDismissKeyboard: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            markButton(.bold, systemImage: "bold")
            markButton(.italic, systemImage: "italic")
            blockButton(.bulletList, label: "Bullet list", systemImage: "list.bullet")
            blockButton(.taskList, label: "Task list", systemImage: "checklist")

            Divider().frame(height: 22).padding(.horizontal, 2)

            linkButton

            Button(action: onInsertImage) {
                Image(systemName: "photo")
                    .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.plain)
            .foregroundStyle(Color.textSecondary)
            .accessibilityLabel("Insert photo")
            .accessibilityShowsLargeContentViewer { Label("Insert photo", systemImage: "photo") }

            moreMenu

            Spacer(minLength: 0)

            Divider().frame(height: 22)

            // Pinned at the end so it is always where the thumb expects it.
            Button(action: onDismissKeyboard) {
                Image(systemName: "keyboard.chevron.compact.down")
                    .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.plain)
            .foregroundStyle(Color.textSecondary)
            .accessibilityLabel("Hide keyboard")
            .accessibilityShowsLargeContentViewer {
                Label("Hide keyboard", systemImage: "keyboard.chevron.compact.down")
            }
        }
        .padding(.horizontal, 4)
        // Eight icons share the screen's width: past this size they overlap and push the last one off
        // it, so a hold on a button shows it large instead.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    /// The rest of the formatting, with the current state ticked. A menu, not a second row, which
    /// would not fit at the accessibility text sizes either.
    private var moreMenu: some View {
        Menu {
            Section("Text") {
                markItem(.underline, label: "Underline", systemImage: "underline")
                markItem(.strike, label: "Strikethrough", systemImage: "strikethrough")
                markItem(.code, label: "Inline code", systemImage: "curlybraces")
            }
            Section("Block") {
                blockItem(.heading(level: 1), label: "Heading 1", systemImage: "textformat.size.larger")
                blockItem(.heading(level: 2), label: "Heading 2", systemImage: "textformat.size")
                blockItem(.heading(level: 3), label: "Heading 3", systemImage: "textformat.size.smaller")
                blockItem(.orderedList, label: "Numbered list", systemImage: "list.number")
                blockItem(.blockquote, label: "Quote", systemImage: "text.quote")
                blockItem(
                    .codeBlock, label: "Code block",
                    systemImage: "chevron.left.forwardslash.chevron.right")
            }
        } label: {
            Image(systemName: "textformat")
                .frame(minWidth: 44, minHeight: 44)
                .background(
                    hasActiveExtra ? Color.surfaceSelected : Color.clear,
                    in: RoundedRectangle(cornerRadius: 8))
        }
        .foregroundStyle(hasActiveExtra ? Color.textAction : Color.textSecondary)
        .accessibilityLabel("More formatting")
        .accessibilityShowsLargeContentViewer { Label("More formatting", systemImage: "textformat") }
    }

    /// Whether something behind the menu is active at the caret, so the button shows it unopened.
    private var hasActiveExtra: Bool {
        let extraMarks: [EditorController.Mark] = [.underline, .strike, .code]
        if extraMarks.contains(where: { selection.marks.contains($0.rawValue) }) { return true }
        let extraBlocks: [EditorController.Block] = [
            .heading(level: 1), .heading(level: 2), .heading(level: 3), .orderedList, .blockquote, .codeBlock,
        ]
        return extraBlocks.contains { selection.isInside($0) }
    }

    // MARK: - Bar buttons

    private var linkButton: some View {
        let active = selection.marks.contains("link")
        return Button(action: onEditLink) {
            Image(systemName: "link")
                .frame(minWidth: 44, minHeight: 44)
                .background(
                    active ? Color.surfaceSelected : Color.clear,
                    in: RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
        .foregroundStyle(active ? Color.textAction : Color.textSecondary)
        .accessibilityLabel("Link")
        .accessibilityAddTraits(active ? .isSelected : [])
        .accessibilityShowsLargeContentViewer { Label("Link", systemImage: "link") }
    }

    private func markButton(_ mark: EditorController.Mark, systemImage: String) -> some View {
        let active = selection.marks.contains(mark.rawValue)
        return Button {
            controller.toggleMark(mark)
        } label: {
            Image(systemName: systemImage)
                .frame(minWidth: 44, minHeight: 44)
                .background(
                    active ? Color.surfaceSelected : Color.clear,
                    in: RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
        .foregroundStyle(active ? Color.textAction : Color.textSecondary)
        .accessibilityLabel(label(for: mark))
        .accessibilityAddTraits(active ? .isSelected : [])
        .accessibilityShowsLargeContentViewer { Label(label(for: mark), systemImage: systemImage) }
    }

    private func blockButton(
        _ block: EditorController.Block, label: String, systemImage: String
    ) -> some View {
        let active = selection.isInside(block)
        return Button {
            controller.toggleBlock(block)
        } label: {
            Image(systemName: systemImage)
                .frame(minWidth: 44, minHeight: 44)
                .background(
                    active ? Color.surfaceSelected : Color.clear,
                    in: RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
        .foregroundStyle(active ? Color.textAction : Color.textSecondary)
        .accessibilityLabel(label)
        .accessibilityAddTraits(active ? .isSelected : [])
        .accessibilityShowsLargeContentViewer { Label(label, systemImage: systemImage) }
    }

    // MARK: - Menu items

    private func markItem(_ mark: EditorController.Mark, label: String, systemImage: String)
        -> some View
    {
        let active = selection.marks.contains(mark.rawValue)
        return Button {
            controller.toggleMark(mark)
        } label: {
            Label(label, systemImage: active ? "checkmark" : systemImage)
        }
    }

    private func blockItem(_ block: EditorController.Block, label: String, systemImage: String)
        -> some View
    {
        let active = selection.isInside(block)
        return Button {
            controller.toggleBlock(block)
        } label: {
            Label(label, systemImage: active ? "checkmark" : systemImage)
        }
    }

    private func label(for mark: EditorController.Mark) -> String {
        switch mark {
        case .bold: return "Bold"
        case .italic: return "Italic"
        case .underline: return "Underline"
        case .strike: return "Strikethrough"
        case .code: return "Inline code"
        }
    }
}

extension EditorController.Block {
    /// The node type the editor reports when the caret is inside this block.
    ///
    /// Mostly the same string sent to toggle it, with one exception: a list's
    /// caret sits inside a `listItem` or `taskItem`, not the list itself, so
    /// matching on the toggle name would leave list buttons never looking
    /// active.
    var matchingNodeType: String {
        switch self {
        case .bulletList, .orderedList: return "listItem"
        case .taskList: return "taskItem"
        default: return nodeType
        }
    }
}
