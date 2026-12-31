import PikosCore
import PikosSupport
import SwiftUI

/// One of a page's details and its value, nil or empty where the page doesn't have it.
enum PageDetail {
    case status(PageStatus)
    case inbox
    case folder(name: String, color: Color?)
    /// The connected calendar that owns the page, in place of its folder.
    case calendar(name: String)
    case date(String?, tone: RowDateTone = .quiet)
    /// The other half of a set date, so it takes the date's tone.
    case time(String?, tone: RowDateTone = .quiet)
    case reminder(Reminder, spoken: String)
    case repeats(RepeatLabel?)
    case priority(PagePriority?)
    case tags([String])
    case readBack(ReadBack)

    enum Reminder {
        case none
        /// Turned off for this page.
        case never
        case byDefault
        case own
        /// Set, but this phone won't ring it, for the reason given.
        case silenced(String)
    }

    /// Something Quick Add's line said that has no chip among its buttons.
    enum ReadBack {
        case unmatchedFolder(String)
        case reminder(String)
        case note
    }

    var spokenLabel: String {
        switch self {
        case .status(let status): return status.chipWords
        case .inbox: return String(localized: "Folder: Inbox")
        case .folder(let name, _): return String(localized: "Folder: \(name)")
        case .calendar(let name): return String(localized: "Calendar: \(name)")
        case .date(nil, _): return String(localized: "When: No date")
        case .date(let day?, .overdue): return String(localized: "When: Overdue, \(day)")
        case .date(let day?, _): return String(localized: "When: \(day)")
        case .time(let time, _): return time.map { String(localized: "Time: \($0)") } ?? String(localized: "Add time")
        case .reminder(_, let spoken): return String(localized: "Reminders: \(spoken)")
        case .repeats(let label): return String(localized: "Repeat: \(label?.full ?? String(localized: "Does not repeat"))")
        case .priority(let priority):
            return String(localized: "Priority: \(priority?.name ?? String(localized: "No priority"))")
        case .tags(let tags):
            let names = tags.isEmpty ? String(localized: "No tags") : tags.map { "#\($0)" }.joined(separator: " ")
            return String(localized: "Tags: \(names)")
        case .readBack(let readBack): return readBack.words
        }
    }
}

/// A page's detail, drawn the same on every screen: on a fill when it's set, its icon alone when it
/// isn't. It chooses the icon, the words, the colour and the shape, so two screens can't differ.
///
/// Drawn alone it answers nothing, as on a page a calendar owns. As the label of a `Button` or `Menu`,
/// use `touchLabel`, and give that control `detailControl`.
struct DetailChip: View {
    static let gap: CGFloat = 6
    /// The line between a date and its time.
    static let ruleWidth: CGFloat = 1

    /// What a 30pt chip, or an icon alone, lacks of a 44pt target on each side.
    fileprivate static let touchInset: CGFloat = 7

    private let content: Content

    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.isHalfOfADetailChip) private var isHalf

    private enum Content {
        case tags([String])
        case face(Face)
    }

    init(_ detail: PageDetail) {
        if case .tags(let tags) = detail, !tags.isEmpty {
            content = .tags(tags)
        } else {
            content = .face(detail.face)
        }
    }

    /// The detail as its icon, still on a fill when it's set, for a row without room for its words.
    init(iconOf detail: PageDetail) {
        content = .face(detail.face.iconAlone)
    }

    init(tag: String) {
        content = .face(Face(words: "#\(tag)"))
    }

    /// How many tags are left after the ones drawn before it.
    init(moreTags count: Int) {
        content = .face(Face(words: "+\(count)"))
    }

    init(tagCount count: Int) {
        content = .face(Face(icon: .symbol("number"), words: "\(count)"))
    }

    var body: some View {
        switch content {
        case .tags(let tags):
            FlowLayout(spacing: Self.gap, lineSpacing: Self.gap) {
                ForEach(tags, id: \.self) { DetailChip(tag: $0) }
            }
        case .face(let face): chip(face)
        }
    }

    /// The width a chip outside the accessibility sizes draws at, for choosing what a row has room for
    /// before anything is drawn. `isHalf` is for one inside a set `DateAndTimeChip`.
    func width(in traits: UITraitCollection, isHalf: Bool = false, marksLate: Bool) -> CGFloat {
        guard case .face(let face) = content else {
            preconditionFailure("the tags are measured one chip at a time")
        }

        let font = UIFont.preferredFont(forTextStyle: .footnote, compatibleWith: traits)
        let late: CGFloat? =
            marksLate && face.lateTone == .overdue ? symbolWidth(LateWithoutColor.symbol, font: font) : nil
        let words = face.words.map { ($0 as NSString).size(withAttributes: [.font: font.monospacedDigits]).width }
        let parts = [face.icon.map { iconWidth($0, in: traits) }, late, words].compactMap { $0 }
        let gaps = Self.innerGap * CGFloat(max(0, parts.count - 1))

        return ceil(parts.reduce(0, +) + gaps + 2 * Self.sidePadding(isFilled: face.isSet || isHalf))
    }

    private func iconWidth(_ icon: Face.Icon, in traits: UITraitCollection) -> CGFloat {
        let metrics = UIFontMetrics(forTextStyle: .footnote)
        switch icon {
        case .symbol(let name):
            let size = metrics.scaledValue(for: Self.symbolSize, compatibleWith: traits)
            return symbolWidth(name, font: .systemFont(ofSize: size))
        case .swatch: return metrics.scaledValue(for: FolderSwatch.side, compatibleWith: traits)
        case .checkbox: return metrics.scaledValue(for: Self.checkboxSize, compatibleWith: traits)
        }
    }

    private func symbolWidth(_ name: String, font: UIFont) -> CGFloat {
        UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(font: font))?.size.width ?? 0
    }

    private static let symbolSize: CGFloat = 14
    private static let checkboxSize: CGFloat = 13
    private static let innerGap: CGFloat = 6

    private static func sidePadding(isFilled: Bool) -> CGFloat { isFilled ? 10 : 8 }

    var touchLabel: some View {
        touchTargetLabel(
            vertical: Self.touchInset, horizontal: Self.touchInset, highlightInset: Self.touchInset)
    }

    private func chip(_ face: Face) -> some View {
        let isLarge = typeSize.isAccessibilitySize
        let sidePadding: CGFloat = isLarge ? 16 : Self.sidePadding(isFilled: face.isSet || isHalf)

        return HStack(spacing: isLarge ? 12 : Self.innerGap) {
            icon(face.icon)
            LateWithoutColor(tone: face.lateTone)
            if let words = face.words {
                Text(words)
                    .lineLimit(isLarge ? 2 : 1)
                    .multilineTextAlignment(.leading)
            }
        }
        .font(.pkChip)
        .monospacedDigit()
        .foregroundStyle(face.tint ?? (face.isSet ? .textSecondary : .textTertiary))
        .padding(.horizontal, sidePadding)
        .padding(.vertical, isLarge ? 9 : 0)
        .frame(minHeight: 30)
        .detailChipFill(isShown: face.isSet && !isHalf)
    }

    @ViewBuilder
    private func icon(_ icon: Face.Icon?) -> some View {
        switch icon {
        case .symbol(let name): Image(systemName: name).symbolSize(Self.symbolSize, beside: .footnote)
        case .swatch(let color): FolderSwatch(color: color)
        case .checkbox(let status): TaskCheckboxMark(status: status, size: Self.checkboxSize, beside: .footnote)
        case nil: EmptyView()
        }
    }
}

/// The date and the time as one chip, each half with a control of its own.
struct DateAndTimeChip<DateControl: View, TimeControl: View>: View {
    /// A page with no date shows the date's icon alone, and has no time to set.
    let isSet: Bool
    @ViewBuilder let date: DateControl
    @ViewBuilder let time: TimeControl

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 0) {
                date
                if isSet {
                    Rectangle().fill(.borderPrimary).frame(width: DetailChip.ruleWidth)
                    time
                }
            }
            // The stack offers each half an equal share first, which cuts a short day beside a longer time.
            .fixedSize(horizontal: true, vertical: false)
            VStack(alignment: .leading, spacing: 0) {
                date
                if isSet { time }
            }
        }
        .environment(\.isHalfOfADetailChip, isSet)
        .detailChipFill(isShown: isSet)
    }
}

extension View {
    /// The outer half of `DetailChip.touchLabel`, on the control around it.
    func detailControl(_ detail: PageDetail) -> some View {
        touchTargetControl(vertical: DetailChip.touchInset, horizontal: DetailChip.touchInset)
            .accessibilityLabel(detail.spokenLabel)
    }

    fileprivate func detailChipFill(isShown: Bool) -> some View {
        modifier(DetailChipFill(isShown: isShown))
    }
}

private struct DetailChipFill: ViewModifier {
    let isShown: Bool

    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        content.background(
            isShown ? Color.surfaceChip : Color.clear,
            in: RoundedRectangle(cornerRadius: typeSize.isAccessibilitySize ? 12 : 8, style: .continuous))
    }
}

private struct FolderSwatch: View {
    let color: Color?

    static let side: CGFloat = 10

    @ScaledMetric(relativeTo: .footnote) private var side = Self.side

    var body: some View {
        RoundedRectangle(cornerRadius: side * 0.3, style: .continuous)
            .fill(color ?? .textDisabled)
            .frame(width: side, height: side)
    }
}

private struct Face {
    enum Icon {
        case symbol(String)
        case swatch(Color?)
        case checkbox(PageStatus)
    }

    var icon: Icon?
    var words: String?
    var isSet = true
    /// Nil for the colour every detail of its kind takes.
    var tint: Color?
    var lateTone = RowDateTone.quiet

    var iconAlone: Face {
        var face = self
        face.words = nil
        return face
    }
}

extension UIFont {
    fileprivate var monospacedDigits: UIFont {
        let feature: [UIFontDescriptor.FeatureKey: Int] = [
            .type: kNumberSpacingType, .selector: kMonospacedNumbersSelector,
        ]
        return UIFont(descriptor: fontDescriptor.addingAttributes([.featureSettings: [feature]]), size: 0)
    }
}

extension PageDetail {
    fileprivate var face: Face {
        switch self {
        case .status(let status): return Face(icon: .checkbox(status), words: status.chipWords)
        case .inbox: return Face(icon: .symbol("tray"), words: String(localized: "Inbox"))
        case .folder(let name, let color): return Face(icon: .swatch(color), words: name)
        case .calendar(let name): return Face(icon: .symbol("calendar.badge.clock"), words: name)
        case .date(let day, let tone):
            return Face(icon: .symbol("calendar"), words: day, isSet: day != nil, tint: tone.chipTint, lateTone: tone)
        case .time(let time, let tone):
            guard let time else { return Face(icon: .symbol("clock"), isSet: false) }
            return Face(words: time, tint: tone.chipTint)
        case .reminder(let reminder, _): return reminder.face
        case .repeats(let label): return Face(icon: .symbol("repeat"), words: label?.short, isSet: label != nil)
        case .priority(let priority):
            return Face(icon: .symbol("flag"), words: priority?.name, isSet: priority != nil, tint: priority?.textColor)
        case .tags: return Face(icon: .symbol("number"), isSet: false)
        case .readBack(let readBack): return Face(icon: .symbol(readBack.symbol), words: readBack.words)
        }
    }
}

extension PageDetail.Reminder {
    fileprivate var face: Face {
        switch self {
        case .none: return Face(icon: .symbol("bell"), isSet: false)
        case .never: return Face(icon: .symbol("bell.slash"), isSet: false)
        case .byDefault: return Face(icon: .symbol("bell"))
        case .own: return Face(icon: .symbol("bell.fill"))
        case .silenced(let why): return Face(icon: .symbol("bell.slash"), words: why)
        }
    }
}

extension PageDetail.ReadBack {
    fileprivate var symbol: String {
        switch self {
        case .unmatchedFolder: return "folder"
        case .reminder: return "bell"
        case .note: return "text.alignleft"
        }
    }

    fileprivate var words: String {
        switch self {
        case .unmatchedFolder(let name): return String(localized: "No folder called \(name)")
        case .reminder(let lead): return lead
        case .note: return String(localized: "Note")
        }
    }
}

extension PageStatus {
    fileprivate var chipWords: String {
        switch self {
        case .open: return String(localized: "Open")
        case .done: return String(localized: "Done")
        case .skipped: return String(localized: "Skipped")
        }
    }
}

extension RowDateTone {
    fileprivate var chipTint: Color? {
        switch self {
        case .overdue: return .statusOverdue
        case .next: return .textDueSoon
        case .now: return .textNow
        case .quiet: return nil
        }
    }
}

private struct IsHalfOfADetailChip: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// Inside `DateAndTimeChip`, which draws the fill both halves share.
    fileprivate var isHalfOfADetailChip: Bool {
        get { self[IsHalfOfADetailChip.self] }
        set { self[IsHalfOfADetailChip.self] = newValue }
    }
}
