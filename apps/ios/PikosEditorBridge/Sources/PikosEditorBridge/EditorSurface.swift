#if canImport(UIKit)

import UIKit
import WebKit

/// The web view the editor runs in, taught to share the keyboard with the fields around it.
final class EditorSurface: WKWebView {
    /// Whether the document has the caret, as the editor last reported it.
    var documentHasCaret = false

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
    override func becomeFirstResponder() -> Bool {
        let isEarly = !documentHasCaret && fieldWithKeyboard != nil
        guard !isEarly else {
            evaluateJavaScript("document.activeElement?.blur()")
            return false
        }

        return super.becomeFirstResponder()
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
