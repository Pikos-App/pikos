import PikosCore
import PikosSupport
import SwiftUI
import UIKit

/// Quick add's line, with the words the parser read coloured where they were typed.
///
/// A text view rather than a `TextField`, which cannot carry colour while it is edited. Restyling
/// waits while the keyboard has marked text, or composing in Japanese or Chinese would lose the
/// candidate under the colouring.
struct QuickAddField: UIViewRepresentable {
    @Binding var text: String
    /// The title the parser left, or nil when it read nothing and there is nothing to colour.
    let parsedTitle: String?
    let priority: Priority?
    let focusOnAppear: Bool
    var selectsOnAppear = false
    let keyboard: Keyboard
    let onSubmit: () -> Void
    var onFocusChange: (Bool) -> Void = { _ in }

    /// Gives up the keyboard while a sheet is over the line, and takes it back after. Left to itself,
    /// the line takes it back when a menu on that sheet closes, and it comes up over the sheet.
    ///
    /// Called from a tap, never from `updateUIView`: resigning during a SwiftUI update makes UIKit ask
    /// SwiftUI who is next, which waits on that same update forever.
    @MainActor
    final class Keyboard {
        fileprivate weak var view: UITextView?
        private var wasHere = false

        func giveUp() {
            wasHere = view?.isFirstResponder ?? false
            view?.resignFirstResponder()
        }

        func takeBack() {
            if wasHere { view?.becomeFirstResponder() }
        }
    }

    static let placeholder = String(localized: "What needs doing?")

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIView(context: Context) -> UITextView {
        let view = FocusingTextView()
        view.focusOnWindow = focusOnAppear
        view.selectsOnFocus = selectsOnAppear
        view.delegate = context.coordinator
        view.font = Coordinator.font
        view.adjustsFontForContentSizeCategory = true
        view.textColor = UIColor(Color.textPrimary)
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.returnKeyType = .next
        view.autocorrectionType = .default
        view.accessibilityLabel = Self.placeholder
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let placeholder = UILabel()
        placeholder.text = Self.placeholder
        placeholder.font = Coordinator.font
        placeholder.adjustsFontForContentSizeCategory = true
        placeholder.numberOfLines = 0
        placeholder.textColor = UIColor(Color.textTertiary)
        placeholder.translatesAutoresizingMaskIntoConstraints = false
        placeholder.isAccessibilityElement = false
        view.addSubview(placeholder)
        NSLayoutConstraint.activate([
            placeholder.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            placeholder.topAnchor.constraint(equalTo: view.topAnchor),
            placeholder.widthAnchor.constraint(lessThanOrEqualTo: view.frameLayoutGuide.widthAnchor),
        ])
        context.coordinator.placeholder = placeholder
        keyboard.view = view
        return view
    }

    /// Takes the keyboard once it is in a window: asked any earlier, during the sheet's presentation,
    /// the request is dropped and the sheet opens with no keyboard.
    final class FocusingTextView: UITextView {
        var focusOnWindow = false
        var selectsOnFocus = false

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard focusOnWindow, window != nil else { return }
            focusOnWindow = false
            becomeFirstResponder()
            if selectsOnFocus { selectedRange = NSRange(location: 0, length: textStorage.length) }
        }
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.parent = self
        if view.text != text {
            view.text = text
        }
        context.coordinator.placeholder?.isHidden = !text.isEmpty
        context.coordinator.restyle(view)
    }

    /// As tall as its text up to five lines, or the height offered when that's less: at the largest
    /// text five lines don't fit over the keyboard, and the overflow would sit under the sheet's title.
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        let width = proposal.width ?? 320
        let shown: UIView = text.isEmpty ? context.coordinator.placeholder ?? uiView : uiView
        let fitted = shown.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        let line = Coordinator.font.lineHeight + Coordinator.font.leading
        let tallest = max(min(proposal.height ?? .infinity, line * 5), line)
        return CGSize(width: width, height: min(max(fitted.height, line), tallest))
    }

    @MainActor
    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: QuickAddField
        weak var placeholder: UILabel?

        static var font: UIFont { UIFont.preferredFont(forTextStyle: .body) }

        init(_ parent: QuickAddField) {
            self.parent = parent
        }

        func textViewDidChange(_ textView: UITextView) {
            parent.text = textView.text
            placeholder?.isHidden = !textView.text.isEmpty
        }

        func textViewDidBeginEditing(_ textView: UITextView) {
            parent.onFocusChange(true)
        }

        func textViewDidEndEditing(_ textView: UITextView) {
            parent.onFocusChange(false)
        }

        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            guard text == "\n" else { return true }
            parent.onSubmit()
            return false
        }

        /// Colours the text storage in place: replacing the text would reset the selection and cut
        /// autocorrect off mid-word.
        func restyle(_ view: UITextView) {
            guard view.markedTextRange == nil else { return }
            let base: [NSAttributedString.Key: Any] = [
                .font: Self.font, .foregroundColor: UIColor(Color.textPrimary),
            ]
            let line = view.text ?? ""
            let storage = view.textStorage
            storage.beginEditing()
            storage.setAttributes(base, range: NSRange(location: 0, length: storage.length))
            if let title = parent.parsedTitle {
                for token in QuickAddHighlight.tokens(in: line, title: title) {
                    storage.addAttribute(
                        .foregroundColor, value: UIColor(color(for: token.kind)),
                        range: NSRange(token.range, in: line))
                }
            }
            storage.endEditing()
            view.typingAttributes = base
        }

        private func color(for kind: QuickAddHighlight.Kind) -> Color {
            switch kind {
            case .when: return .textAction
            case .priority:
                return parent.priority.map { Color(PikosToken.priorityText($0)) } ?? .textSecondary
            case .tag, .folder, .note: return .textTertiary
            }
        }
    }
}
