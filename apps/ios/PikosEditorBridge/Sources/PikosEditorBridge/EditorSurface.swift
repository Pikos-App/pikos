#if canImport(UIKit)

import UIKit
import WebKit

/// The web view the editor runs in, taught to share the keyboard with the fields around it.
final class EditorSurface: WKWebView {
    /// Whether the document has the caret, as the editor last reported it.
    var documentHasCaret = false

    /// SwiftUI gives a view an empty size before its real one. A page already loaded would be laid out in no
    /// width, and a tap before the next layout would miss it.
    override var frame: CGRect {
        get { super.frame }
        set {
            guard !newValue.isEmpty else { return }
            super.frame = newValue
        }
    }

    private static let keyboardNotifications = [
        UIResponder.keyboardWillShowNotification, UIResponder.keyboardDidShowNotification,
        UIResponder.keyboardWillHideNotification, UIResponder.keyboardDidHideNotification,
        UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidChangeFrameNotification,
    ]

    /// SwiftUI already shrinks this view to end above the keyboard. WebKit measures the keyboard too,
    /// and would scroll the page to clear one that no longer covers it, so it isn't told. The editor
    /// brings its caret into view when the view shrinks.
    func leavesTheKeyboardToTheHost() {
        for name in Self.keyboardNotifications {
            NotificationCenter.default.removeObserver(self, name: name, object: nil)
        }
    }

    /// WebKit asks for the keyboard twice: on any tap, before it knows what was tapped, then again once
    /// the document has the caret. Taking it from a field on the first drops the keyboard, and the
    /// layout that follows moves the page out from under the tap.
    ///
    /// The second ask comes only when the tap moves the document's focus. A document that had the caret
    /// before keeps its element focused, so that is cleared first, ahead of the tap reaching it.
    ///
    /// The second ask can come before the editor's word that it has the caret. Refusing it too would
    /// clear the caret the tap just placed, and the tap would do nothing, so a tap is refused only once.
    override func becomeFirstResponder() -> Bool {
        let isEarly = !documentHasCaret && fieldWithKeyboard != nil && !hasRefusedThisTap
        guard !isEarly else {
            hasRefusedThisTap = true
            evaluateJavaScript("document.activeElement?.blur()")
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.tapSettles) { [weak self] in
                self?.finishRefusedTap()
            }
            return false
        }

        return super.becomeFirstResponder()
    }

    /// Longer than WebKit takes from its first ask to its second, and shorter than a wait anyone notices.
    private static let tapSettles: TimeInterval = 0.3

    private var hasRefusedThisTap = false

    /// Takes the keyboard for a tap that put the caret in the document without a second ask.
    private func finishRefusedTap() {
        evaluateJavaScript("document.activeElement?.isContentEditable === true") { [weak self] answer, _ in
            guard let self else { return }

            let isWriting = answer as? Bool ?? false
            if isWriting && self.fieldWithKeyboard != nil { _ = self.becomeFirstResponder() }
            self.hasRefusedThisTap = false
        }
    }

    /// The text field outside the document that has the keyboard, if one does.
    var fieldWithKeyboard: UIView? {
        guard let holder = window?.firstResponderInside, holder is UIKeyInput, !holder.isDescendant(of: self)
        else { return nil }

        return holder
    }
}

extension UIView {
    fileprivate var firstResponderInside: UIView? {
        if isFirstResponder { return self }

        for view in subviews {
            if let found = view.firstResponderInside { return found }
        }

        return nil
    }
}

#endif
