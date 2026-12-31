import PikosCore
import PikosSupport
import SwiftUI

/// The completion checkbox: the desktop's square, stroked red for urgent and amber for high.
///
/// Its own view beside the row's link rather than inside it: a Button in a link's label does not
/// reliably receive the tap.
struct CompletionToggle: View {
    let pageTitle: String
    let status: PageStatus
    var priority: PagePriority? = nil
    let onToggle: (Bool) -> Void

    var body: some View {
        Button {
            onToggle(!status.isClosed)
        } label: {
            TaskCheckboxMark(status: status, stroke: stroke, size: 19, beside: .body)
                .modifier(CheckboxSlot())
        }
        .buttonStyle(.plain)
        // `contentShape` must follow the frame, or the hit area stays the size of the glyph.
        .contentShape(Rectangle())
        .completionSpoken(pageTitle: pageTitle, status: status, value: spokenValue)
        // The button stays for VoiceOver, which activates it directly.
        .overlay { EveryTap { onToggle(!status.isClosed) }.accessibilityHidden(true) }
        .pointerHighlight()
    }

    private var spokenValue: String {
        let skipped = status == .skipped ? status.spoken : nil

        return [skipped, priority.map { "\($0.name) priority" }].compactMap { $0 }.joined(separator: ", ")
    }

    private var stroke: Color {
        switch priority {
        case .urgent: return .priorityUrgent
        case .high: return .statusDueSoon
        default: return .borderControl
        }
    }
}

/// Takes a finger's taps on a checkbox. UIKit's recognizer, since a SwiftUI one drops a second quick
/// tap in one place, which is how a tick is taken back, and waits on the row's hold menu and drag.
private struct EveryTap: UIViewRepresentable {
    let action: () -> Void

    final class Taps: NSObject {
        var action: () -> Void = {}

        @objc func tapped() { action() }
    }

    func makeCoordinator() -> Taps { Taps() }

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.addGestureRecognizer(
            UITapGestureRecognizer(target: context.coordinator, action: #selector(Taps.tapped)))
        return view
    }

    func updateUIView(_ view: UIView, context: Context) { context.coordinator.action = action }
}

extension View {
    /// What VoiceOver and Voice Control call the control that completes or reopens a page.
    func completionSpoken(pageTitle: String, status: PageStatus, value: String) -> some View {
        let title = pageTitle.isEmpty ? String(localized: "Untitled") : pageTitle
        let command =
            status.isClosed ? String(localized: "Reopen \(title)") : String(localized: "Complete \(title)")
        let mark =
            switch status {
            case .open: String(localized: "Mark as done")
            case .done: String(localized: "Mark as not done")
            case .skipped: String(localized: "Reopen")
            }

        return self.accessibilityLabel(mark)
            .accessibilityInputLabels([command, mark])
            .accessibilityValue(value)
            .accessibilityAddTraits(status == .done ? .isSelected : [])
    }
}

extension PriorityWithoutColor {
    init(_ stored: Int64, isClosed: Bool) {
        self.init(stored: stored, isClosed: isClosed, color: PagePriority(stored: stored)?.textColor ?? .textPrimary)
    }
}

/// The room a row's checkbox or select circle takes: 44 points, or more once the title's first line
/// is taller than that leaves room for, so the mark stays centred on that line at every text size.
private struct CheckboxSlot: ViewModifier {
    /// Matches the space a comfortable row keeps above its title.
    private static let lineInset: CGFloat = 12
    private static let sideInset: CGFloat = 6

    /// The select circle's size, so the slot is one width whichever mark is in it.
    @ScaledMetric(relativeTo: .body) private var widestMark: CGFloat = 21

    func body(content: Content) -> some View {
        ZStack {
            Text(verbatim: " ")
                .font(.pkHeadingSm)
                .padding(.vertical, Self.lineInset)
                .accessibilityHidden(true)
            content
        }
        .frame(width: max(44, widestMark + 2 * Self.sideInset))
        .frame(minHeight: 44)
    }
}

/// Select mode's circle, drawn in the checkbox's slot. The system's edit-mode circle takes a wider
/// gutter of its own, so it sits off the checkbox and pushes the title along. Hidden from VoiceOver:
/// the row carries the selected state, and a reorder handle is named after the row's first element.
struct SelectionMark: View {
    let isSelected: Bool

    var body: some View {
        Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
            .symbolSize(21, beside: .body)
            .foregroundStyle(isSelected ? Color.interactiveFill : Color.borderControl)
            .modifier(CheckboxSlot())
            .accessibilityHidden(true)
    }
}

extension AnyLayout {
    /// A row's title with its date beside it, or under it at accessibility sizes, where a date beside
    /// the title leaves it one letter wide.
    static func titleAndDate(at typeSize: DynamicTypeSize) -> AnyLayout {
        typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 3))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
    }
}

extension Int {
    /// Lines a page's or folder's name may take in a list. At accessibility sizes two hold only two or three words.
    static func titleLines(at typeSize: DynamicTypeSize) -> Int { typeSize.isAccessibilitySize ? 4 : 2 }
}

/// One page in the list, without its checkbox — see `CompletionToggle`.
struct PageRow: View {
    let page: PageSummary
    /// On in the date views, where rows from every folder sit together; off inside a folder.
    var showsFolder = false
    let dateTone: RowDateTone
    /// Makes the date a menu of days to send the page to. Nil in select mode, where a tap selects.
    var dateActions: Binding<PageActionState>? = nil
    /// When a ticked repeating page is next due, in place of its date. Handed in rather than read
    /// from the store, so the row keeps it while it fades out.
    var comesBack: String? = nil

    @Environment(SettingsStore.self) private var settings
    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(\.dynamicTypeSize) private var typeSize

    private var isClosed: Bool { page.pageStatus.isClosed }
    private var displayTitle: String { page.title.isEmpty ? String(localized: "Untitled") : page.title }

    var body: some View {
        let stacksDate = typeSize.isAccessibilitySize
        let titleLine = AnyLayout.titleAndDate(at: typeSize)
        VStack(alignment: .leading, spacing: 3) {
            titleLine {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    PriorityWithoutColor(page.priority, isClosed: isClosed)
                    Text(displayTitle)
                        .foregroundStyle(isClosed ? Color.textTertiary : Color.textPrimary)
                        .lineLimit(.titleLines(at: typeSize))
                }
                .font(.pkHeadingSm)
                if !stacksDate {
                    Spacer(minLength: 4)
                }
                if hasDate || page.isRecurring || shownFolder != nil {
                    dateAndMarks
                }
            }

            if let subtitle {
                Text(subtitle)
                    .font(.pkBodySm)
                    .foregroundStyle(.textTertiary)
                    .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 12 + settings.listDensity.rowPadding)
        .padding(.bottom, 11 + settings.listDensity.rowPadding)
    }

    private var subtitle: String? {
        guard settings.listDensity != .compact, let subtitle = page.subtitle, !subtitle.isEmpty else { return nil }

        return subtitle
    }

    private var hasDate: Bool { comesBack != nil || page.scheduledStart != nil }

    /// In the desktop row's order: whether the page repeats, its date, and in the date views its
    /// folder's colour. Tags aren't listed; the page shows them.
    private var dateAndMarks: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if page.isRecurring {
                Image(systemName: "repeat")
                    .symbolSize(11, weight: .medium, beside: .footnote)
                    .foregroundStyle(.textTertiary)
                    .accessibilityLabel("Repeats")
            }
            date
            if let shownFolder {
                ZStack {
                    // A circle has no baseline, so without a line of text it would sit on the date's.
                    Text(verbatim: " ")
                        .font(.pkChip)
                        .accessibilityHidden(true)
                    FolderDot(Color(hex: shownFolder.color) ?? .textDisabled, beside: .footnote)
                        .accessibilityLabel("In \(shownFolder.name)")
                }
            }
        }
    }

    @ViewBuilder
    private var date: some View {
        let stacksDate = typeSize.isAccessibilitySize
        if let comesBack {
            Text(comesBack)
                .font(.pkChip)
                .foregroundStyle(.textTertiary)
                .lineLimit(stacksDate ? nil : 1)
                .fixedSize(horizontal: !stacksDate, vertical: true)
                .onAppear { FeedbackRecord.note(comesBack, in: .moved) }
        } else if let scheduled = page.scheduledStart {
            let label = ScheduleLabel(iso: scheduled, end: page.scheduledEnd, tone: dateTone, today: route.today)
            if let dateActions, !page.scheduleLocked {
                Menu {
                    PageWhenItems(page: PageFacts(page), choices: WhenChoice.allCases, state: dateActions)
                } label: {
                    label.touchTargetLabel()
                }
                .touchTargetControl()
                .menuStyle(.button)
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "When: \(label.spokenLabel)"))
                .accessibilityInputLabels([String(localized: "When \(displayTitle)"), label.spokenLabel])
            } else {
                label
            }
        }
    }

    private var shownFolder: Folder? {
        guard showsFolder, let id = page.folderId else { return nil }

        return store.folders.first { $0.id == id }
    }
}

/// A page's date the way the desktop's row prints it, coloured by its `RowDateTone`.
///
/// "Today" and "Tomorrow" are words, and a time today is only its time. A page on now is "Now",
/// spoken with its end.
struct ScheduleLabel: View {
    let tone: RowDateTone

    @Environment(\.dynamicTypeSize) private var typeSize

    /// Any time in the day "Today" names.
    private let today: Date

    private let date: RowDate

    init(iso: String, end: String?, tone: RowDateTone, today: Date) {
        date = RowDate(start: iso, end: end)
        self.tone = tone
        self.today = today
    }

    var body: some View {
        // Beside a title the date keeps its width. On a line of its own it can be wider than the screen.
        let wraps = typeSize.isAccessibilitySize
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            LateWithoutColor(tone: tone)
            Text(formatted)
                .monospacedDigit()
                .multilineTextAlignment(.leading)
                .lineLimit(wraps ? nil : 1)
                .fixedSize(horizontal: !wraps, vertical: true)
                .accessibilityLabel(spokenLabel)
        }
        .font(.pkChip)
        .foregroundStyle(color)
    }

    var spokenLabel: String {
        switch tone {
        case .overdue: return String(localized: "Overdue, \(formatted)")
        case .now: return date.untilEnd(today: today)
        case .next, .quiet: return formatted
        }
    }

    private var color: Color {
        switch tone {
        case .overdue: return .statusOverdue
        case .next: return .textDueSoon
        case .now: return .textNow
        case .quiet: return .textTertiary
        }
    }

    private var formatted: String {
        tone == .now ? String(localized: "Now") : date.text(today: today)
    }
}
