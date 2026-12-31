import PikosSupport
import SwiftUI

extension ShapeStyle where Self == Color {
    static var surfacePrimary: Color { Color(PikosToken.surfacePrimary) }
    static var surfaceSecondary: Color { Color(PikosToken.surfaceSecondary) }
    static var surfaceTertiary: Color { Color(PikosToken.surfaceTertiary) }
    static var surfaceElevated: Color { Color(PikosToken.surfaceElevated) }
    static var surfaceInset: Color { Color(PikosToken.surfaceInset) }
    static var surfaceChip: Color { Color(PikosToken.surfaceChip) }
    static var surfaceHover: Color { Color(PikosToken.surfaceHover) }
    static var surfaceActive: Color { Color(PikosToken.surfaceActive) }
    static var surfaceSelected: Color { Color(PikosToken.surfaceSelected) }
    static var surfaceNavSelected: Color { Color(PikosToken.surfaceNavSelected) }

    static var textPrimary: Color { Color(PikosToken.textPrimary) }
    static var textSecondary: Color { Color(PikosToken.textSecondary) }
    static var textTertiary: Color { Color(PikosToken.textTertiary) }
    static var textDisabled: Color { Color(PikosToken.textDisabled) }
    static var textInverse: Color { Color(PikosToken.textInverse) }
    /// The one teal for anything read as text. The desktop's link and brand teals fall under 4.5:1 on
    /// the light grounds, so the phone does not expose them.
    static var textAction: Color { Color(PikosToken.textAction) }
    static var textDueSoon: Color { Color(PikosToken.textDueSoon) }
    static var textNow: Color { Color(PikosToken.textNow) }

    static var borderPrimary: Color { Color(PikosToken.borderPrimary) }
    static var borderSecondary: Color { Color(PikosToken.borderSecondary) }
    static var borderSubtle: Color { Color(PikosToken.borderSubtle) }
    static var borderControl: Color { Color(PikosToken.borderControl) }

    static var interactivePrimary: Color { Color(PikosToken.interactivePrimary) }
    static var interactiveSecondary: Color { Color(PikosToken.interactiveSecondary) }
    static var interactiveFill: Color { Color(PikosToken.interactiveFill) }
    static var interactiveFillNeutral: Color { Color(PikosToken.interactiveFillNeutral) }

    /// The system's red, for a swipe that deletes. Set as a tint on each one, since the app's own tint
    /// overrides what a destructive role would draw.
    /// access-ok: the system's red has its own dark value.
    static var swipeDestructive: Color { .red }

    static var statusOverdue: Color { Color(PikosToken.statusOverdue) }
    static var statusDueSoon: Color { Color(PikosToken.statusDueSoon) }
    static var statusOpen: Color { Color(PikosToken.statusOpen) }
    static var statusDone: Color { Color(PikosToken.statusDone) }

    static var priorityUrgent: Color { Color(PikosToken.priorityUrgent) }

    static var iconToday: Color { Color(PikosToken.iconToday) }
    static var iconUpcoming: Color { Color(PikosToken.iconUpcoming) }
    static var iconInbox: Color { Color(PikosToken.iconInbox) }
}

/// The desktop's type scale on a phone: each step is the desktop size × 1.15, snapped to the
/// nearest Dynamic Type style so it still follows the reader's text size. Weights carry over.
extension Font {
    static let pkDisplay = Font.system(.title, weight: .semibold)
    static let pkHeadingLg = Font.system(.title3, weight: .semibold)
    static let pkHeadingSm = Font.system(.body, weight: .medium)
    static let pkBody = Font.system(.callout)
    static let pkBodyMedium = Font.system(.callout, weight: .medium)
    static let pkBodySm = Font.system(.subheadline)
    static let pkUI = Font.system(.subheadline, weight: .medium)
    static let pkUISm = Font.system(.caption, weight: .medium)
    static let pkChip = Font.system(.footnote)
    static let pkSectionLabel = Font.system(.footnote, weight: .semibold)
    static let pkMono = Font.system(.footnote, design: .monospaced)

    /// The phone's own: a pane's name sits where the desktop has a sidebar, so it carries more weight.
    static let pkScreenTitle = Font.system(.title2, weight: .semibold)
}

extension Animation {
    /// The phone's own moves, like a pane, the drawer or a bar: short enough that nobody waits on it.
    /// A move worth showing says what it means in this time, and one that needs longer is there for
    /// its own sake.
    static let pkQuick = Animation.snappy(duration: 0.2)

    /// A moment the desktop animates too, on its curve and at its length.
    static let desktopQuick = desktop(PikosMotion.quick)
    static let desktopBase = desktop(PikosMotion.base)
    static let desktopSlow = desktop(PikosMotion.slow)

    static func desktop(_ duration: Double) -> Animation {
        let curve = PikosMotion.easeOut
        return .timingCurve(curve.x1, curve.y1, curve.x2, curve.y2, duration: duration)
    }
}

extension View {
    /// The desktop's section label: "Folders", "Mon 14", "Overdue".
    func sectionLabelStyle(_ color: Color = .textSecondary) -> some View {
        self.font(.pkSectionLabel)
            // A form's header is drawn in capitals unless told otherwise.
            .textCase(nil)
            .foregroundStyle(color)
    }

    /// A settings-style form on the desktop's warm neutrals instead of the system's blue-gray.
    func pikosFormStyle() -> some View {
        self.scrollContentBackground(.hidden)
            .background(.surfaceTertiary)
    }

    /// The tint for a date picker showing `day`. iOS fills a chosen today with the tint and writes on it
    /// in white, which dark's own accent is too light for. Any other day keeps that accent, since the
    /// darker one is too dim as the number of a today that isn't chosen.
    func datePickerTint(showing day: Date) -> some View {
        self.tint(Calendar.current.isDateInToday(day) ? .interactiveFill : .textAction)
    }

    /// The inner half of a 44pt touch target for a control drawn smaller: pads the control's label
    /// out to the target and makes all of it hittable. The control itself then takes the room back
    /// with `touchTargetControl`, given the same insets, so a compact byline or header keeps its
    /// spacing. Taking it back inside the label instead shrinks the control to its words, and only
    /// the words answer a finger, since a control is hit only within its own frame.
    ///
    /// `highlightInset` is how far inside the target its drawn edge sits, for a control with a fill.
    func touchTargetLabel(vertical: CGFloat = 14, horizontal: CGFloat = 6, highlightInset: CGFloat = 0) -> some View {
        self.padding(.vertical, vertical)
            .padding(.horizontal, horizontal)
            .contentShape(Rectangle())
            .pointerHighlight(in: RoundedRectangle(cornerRadius: 8, style: .continuous).inset(by: highlightInset))
    }

    /// The outer half of `touchTargetLabel`, on the `Button` or `Menu` around that label.
    func touchTargetControl(vertical: CGFloat = 14, horizontal: CGFloat = 6) -> some View {
        self.padding(.vertical, -vertical)
            .padding(.horizontal, -horizontal)
    }

    /// What an iPad's pointer lights up over a control drawn here, which only the system's own button
    /// styles do unasked. Not for a plain row, where it would light the whole list as the pointer crosses.
    ///
    /// `sideRoom` widens the highlight past words that would otherwise touch its edges, moving nothing.
    func pointerHighlight(
        in shape: some Shape = RoundedRectangle(cornerRadius: 8, style: .continuous), sideRoom: CGFloat = 0
    ) -> some View {
        self.padding(.horizontal, sideRoom)
            .contentShape(.hoverEffect, shape)
            .modifier(PointerHighlight())
            .padding(.horizontal, -sideRoom)
    }

    /// A symbol drawn at its own size at the default text size, growing as the `beside` style does.
    func symbolSize(
        _ size: CGFloat, weight: Font.Weight = .regular, beside textStyle: Font.TextStyle
    ) -> some View {
        self.modifier(SymbolSize(size: size, weight: weight, textStyle: textStyle))
    }

    /// The rows of a `pikosFormStyle` form, on the raised surface. Left alone they take the system's
    /// grouped grey, which on the dark theme's warm ground reads as another app. Applied to the form's
    /// content rather than the form, because a row background is read off each row.
    func pikosFormRows() -> some View {
        self.listRowBackground(Color.surfaceElevated)
    }

    /// `disabled` for a form's button whose label is more than plain words. The system dims plain words
    /// itself but only takes the tint off a label, which leaves it darker than when it could be tapped.
    func disabledFormButton(_ isDisabled: Bool) -> some View {
        disabled(isDisabled).opacity(isDisabled ? 0.4 : 1)
    }
}

private struct PointerHighlight: ViewModifier {
    @Environment(\.isEnabled) private var isEnabled

    func body(content: Content) -> some View {
        content.hoverEffect(.highlight, isEnabled: isEnabled)
    }
}

private struct SymbolSize: ViewModifier {
    @ScaledMetric private var size: CGFloat
    private let weight: Font.Weight

    init(size: CGFloat, weight: Font.Weight, textStyle: Font.TextStyle) {
        _size = ScaledMetric(wrappedValue: size, relativeTo: textStyle)
        self.weight = weight
    }

    func body(content: Content) -> some View {
        content.font(.system(size: size, weight: weight))
    }
}

/// A folder's colour beside its name, growing as the `beside` style does.
struct FolderDot: View {
    private let color: Color
    @ScaledMetric private var size: CGFloat

    init(_ color: Color, size: CGFloat = 8, beside textStyle: Font.TextStyle) {
        self.color = color
        _size = ScaledMetric(wrappedValue: size, relativeTo: textStyle)
    }

    var body: some View {
        Circle().fill(color).frame(width: size, height: size)
    }
}

/// A count that rolls to its new number, down for one fewer and up for one more. One that has just
/// appeared is still, and with Reduce Motion the number swaps.
struct RollingCount: ViewModifier {
    let value: Int

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .contentTransition(reduceMotion ? .identity : .numericText(value: Double(value)))
            .animation(reduceMotion ? nil : .desktopBase, value: value)
    }
}

/// The square checkbox the desktop draws, with its stroke carrying priority while open, a tick once
/// done and a dash once skipped. It grows as the `beside` style does.
///
/// Finished while on screen, it fills teal and draws its check, then settles to grey. One that comes
/// on screen already done is still.
struct TaskCheckboxMark: View {
    private let status: PageStatus
    private let stroke: Color
    @ScaledMetric private var size: CGFloat

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isTeal = false
    @State private var ticks = 0

    init(status: PageStatus, stroke: Color = .borderControl, size: CGFloat, beside textStyle: Font.TextStyle) {
        self.status = status
        self.stroke = stroke
        _size = ScaledMetric(wrappedValue: size, relativeTo: textStyle)
    }

    private var isDone: Bool { status == .done }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: size * 0.25, style: .continuous) }

    var body: some View {
        box
            .overlay { teal }
            .overlay { check }
            .overlay { dash }
            .animation(.desktopQuick, value: status)
            .frame(width: size, height: size)
            .keyframeAnimator(initialValue: 1, trigger: reduceMotion ? 0 : ticks) { mark, scale in
                mark.scaleEffect(scale)
            } keyframes: { _ in
                MoveKeyframe(0.86)
                CubicKeyframe(1.12, duration: PikosMotion.slow * 0.55)
                CubicKeyframe(1, duration: PikosMotion.slow * 0.45)
            }
            .onChange(of: status) { was, now in
                isTeal = was == .open && now == .done
                guard isTeal else { return }

                ticks += 1
                FeedbackRecord.note("teal", in: .moved)
            }
            .task(id: ticks) {
                guard isTeal else { return }

                do {
                    try await Task.sleep(for: .seconds(TickMoment.settles))
                    guard isTeal else { return }

                    isTeal = false
                    FeedbackRecord.note("grey", in: .moved)
                } catch {
                    // Ticked again, or gone from the screen.
                }
            }
    }

    private var box: some View {
        shape
            .strokeBorder(outline, lineWidth: max(1.5, size * 0.075))
            .background(shape.fill(isDone ? Color.textTertiary.opacity(0.55) : Color.clear))
            // The grey waits until the teal covers it.
            .animation(isDone ? .desktopQuick.delay(PikosMotion.quick) : .desktopQuick, value: status)
    }

    private var teal: some View {
        shape
            .fill(.interactiveFill)
            .scaleEffect(isTeal || isDone || reduceMotion ? 1 : 0.35)
            .opacity(isTeal ? 1 : 0)
            .animation(isTeal || !isDone ? .desktopQuick : .desktopBase, value: isTeal)
    }

    @ViewBuilder
    private var dash: some View {
        if status == .skipped {
            Image(systemName: "minus")
                .font(.system(size: size * 0.55, weight: .bold))
                .foregroundStyle(.textTertiary)
                .transition(reduceMotion ? .opacity : .scale(scale: 0.5).combined(with: .opacity))
        }
    }

    private var check: some View {
        CheckStroke()
            .trim(from: 0, to: isDone || reduceMotion ? 1 : 0)
            // access-ok: white is on the tick's teal, then on its grey as the desktop draws it.
            .stroke(.white, style: StrokeStyle(lineWidth: size * 0.11, lineCap: .round, lineJoin: .round))
            .animation(
                isDone ? .desktopBase.delay(TickMoment.checkStarts) : .desktopQuick, value: status
            )
            .opacity(isDone ? 1 : 0)
    }

    private var outline: Color {
        switch status {
        case .open: return stroke
        case .done: return .clear
        case .skipped: return .textTertiary.opacity(0.55)
        }
    }
}

/// A check drawn short side first, as a pen makes one.
private struct CheckStroke: Shape {
    func path(in rect: CGRect) -> Path {
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: rect.minX + rect.width * x, y: rect.minY + rect.height * y)
        }

        var path = Path()
        path.move(to: point(0.28, 0.53))
        path.addLine(to: point(0.43, 0.68))
        path.addLine(to: point(0.72, 0.33))
        return path
    }
}
