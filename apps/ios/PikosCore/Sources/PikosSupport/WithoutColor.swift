import SwiftUI
import WidgetKit

/// The mark beside an urgent or high page's title while colour can't say it. Only
/// those two draw a coloured checkbox, so only they need one.
///
/// Hidden from VoiceOver, which hears the priority in words.
public struct PriorityWithoutColor: View {
    @DifferentiatesWithoutColor private var isShown

    private let mark: String?
    private let color: Color

    public init(stored: Int64, isClosed: Bool, color: Color) {
        switch stored {
        case 1 where !isClosed: mark = "!!"
        case 2 where !isClosed: mark = "!"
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

/// The glyph beside a red date while colour can't say it. Hidden from VoiceOver,
/// since the date already says Overdue.
public struct LateWithoutColor: View {
    public static let symbol = "clock.badge.exclamationmark"

    @DifferentiatesWithoutColor private var isShown

    private let tone: RowDateTone

    public init(tone: RowDateTone) {
        self.tone = tone
    }

    public var body: some View {
        if isShown, tone == .overdue {
            Image(systemName: Self.symbol)
                .accessibilityHidden(true)
        }
    }
}

/// Whether the system's Differentiate Without Colour setting is on, or a widget is on a clear or tinted home
/// screen or the lock screen, which paint everything one colour. A debug build also takes
/// `PIKOS_WITHOUT_COLOR`, since neither a UI test nor the screen tour can reach the setting.
@propertyWrapper
public struct DifferentiatesWithoutColor: DynamicProperty {
    @Environment(\.accessibilityDifferentiateWithoutColor) private var isSettingOn
    @Environment(\.widgetRenderingMode) private var renderingMode

    public init() {}

    public var wrappedValue: Bool {
        #if DEBUG
            if ProcessInfo.processInfo.environment["PIKOS_WITHOUT_COLOR"] == "1" { return true }
        #endif

        return isSettingOn || renderingMode != .fullColor
    }
}
