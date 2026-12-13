import SwiftUI

extension Text {
    /// A field's prompt in the app's own faint text. Left to the system, a placeholder is too dim to
    /// read on the dark surfaces. A field in an alert keeps the system's, as the rest of the alert does.
    public static func placeholder(_ key: LocalizedStringKey) -> Text {
        placeholder(Text(key))
    }

    public static func placeholder(_ text: Text) -> Text {
        text.foregroundStyle(Color(PikosToken.textDisabled))
    }
}
