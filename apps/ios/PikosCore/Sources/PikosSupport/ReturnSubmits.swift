import SwiftUI

extension Binding where Value == String {
    /// For a field that wraps but holds one line, like a title: a `TextField` with a vertical axis
    /// types Return as a line break and never runs its `onSubmit`, so the break is caught here.
    @MainActor
    public func returnSubmits(_ submit: @escaping @MainActor () -> Void) -> Binding<String> {
        Binding(
            get: { wrappedValue },
            set: { typed in
                wrappedValue = OneLine.text(typed, replacing: wrappedValue)

                let hasLineBreak = typed.contains(where: \.isNewline)
                if hasLineBreak { submit() }
            })
    }
}

enum OneLine {
    /// Return leaves the text as it was, even inside a word. Pasted lines are joined with spaces.
    static func text(_ typed: String, replacing current: String) -> String {
        let isOnlyReturn = typed.filter { !$0.isNewline } == current
        if isOnlyReturn { return current }

        return typed.split(whereSeparator: \.isNewline).joined(separator: " ")
    }
}
