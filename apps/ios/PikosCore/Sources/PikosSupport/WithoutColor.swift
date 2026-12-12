import SwiftUI

/// The mark beside an urgent or high page's title while Differentiate Without Colour is on. Only
/// those two draw a coloured checkbox, so only they need one.
///
/// Hidden from VoiceOver, which hears the priority from the checkbox.
public struct PriorityWithoutColor: View {
    @DifferentiatesWithoutColor private var isShown

    private let mark: String?
    private let color: Color

    public init(stored: Int64, isDone: Bool, color: Color) {
        switch stored {
        case 1 where !isDone: mark = "!!"
        case 2 where !isDone: mark = "!"
        default: mark = nil
        }
        self.color = color
    }

    public var body: some View {
        if isShown, let mark {
            Text(verbatim: mark)
                .fontWeight(.heavy)
                .foregroundStyle(color)
                .accessibilityHidden(true)
        }
    }
}

/// The glyph beside a red date while Differentiate Without Colour is on. Hidden from VoiceOver,
/// since the date already says Overdue.
public struct LateWithoutColor: View {
    @DifferentiatesWithoutColor private var isShown

    private let tone: RowDateTone

    public init(tone: RowDateTone) {
        self.tone = tone
    }

    public var body: some View {
        if isShown, tone == .overdue {
            Image(systemName: "clock.badge.exclamationmark")
                .accessibilityHidden(true)
        }
    }
}

/// Whether the system's Differentiate Without Colour setting is on. A debug build also takes
/// `PIKOS_WITHOUT_COLOR`, since neither a UI test nor the screen tour can reach the setting.
@propertyWrapper
private struct DifferentiatesWithoutColor: DynamicProperty {
    @Environment(\.accessibilityDifferentiateWithoutColor) private var isSettingOn

    var wrappedValue: Bool {
        #if DEBUG
            if ProcessInfo.processInfo.environment["PIKOS_WITHOUT_COLOR"] == "1" { return true }
        #endif

        return isSettingOn
    }
}
