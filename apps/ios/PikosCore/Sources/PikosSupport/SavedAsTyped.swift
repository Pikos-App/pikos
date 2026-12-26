import Foundation

/// A field that is saved while it still has the keyboard, and what the workspace holds of it, so a
/// change from another device and typing that isn't saved yet never overwrite each other.
public struct SavedAsTyped: Equatable {
    public var typed: String
    public private(set) var stored: String
    /// Counts as held until its save fails, or leaving the field meanwhile would write it twice.
    private var saving: String?

    public init(_ stored: String) {
        typed = stored
        self.stored = stored
    }

    public var trimmed: String { Self.trim(typed) }
    public var hasUnsavedTyping: Bool { trimmed != Self.trim(saving ?? stored) }

    public mutating func startSaving(_ text: String) {
        saving = text
    }

    public mutating func finishSaving(_ text: String, succeeded: Bool) {
        if succeeded { stored = text }

        let isLatestSave = saving == text
        if isLatestSave { saving = nil }
    }

    /// The workspace was read again and holds `text`, from another device or from this field's own
    /// save.
    public mutating func reread(_ text: String, isEditing: Bool) {
        // Taking its own save back would drop a space typed since, between two words.
        let isOwnSave = isEditing && text == stored
        let isAhead = saving != nil || hasUnsavedTyping
        let keepsTyping = isOwnSave || (isEditing && isAhead)
        stored = text

        if !keepsTyping { typed = text }
    }

    private static func trim(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
