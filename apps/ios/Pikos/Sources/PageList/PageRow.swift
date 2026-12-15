import PikosCore
import PikosSupport
import SwiftUI

/// The completion checkbox: the desktop's square, stroked red for urgent and amber for high.
///
/// Its own view beside the row's link rather than inside it: a Button in a link's label does not
/// reliably receive the tap.
struct CompletionToggle: View {
    let pageTitle: String
    let isDone: Bool
    var priority: PagePriority? = nil
    var textStyle: Font.TextStyle = .callout
    let onToggle: (Bool) -> Void

    var body: some View {
        Button {
            onToggle(!isDone)
        } label: {
            TaskCheckboxMark(isDone: isDone, stroke: stroke, size: 19, beside: textStyle)
                .modifier(CheckboxSlot())
        }
        .buttonStyle(.plain)
        // `contentShape` must follow the frame, or the hit area stays the size of the glyph.
        .contentShape(Rectangle())
        // Ahead of the row's hold menu and drag, which made a plain button's tap wait about half a
        // second on a phone. The button stays for VoiceOver, which activates it directly.
        .highPriorityGesture(TapGesture().onEnded { onToggle(!isDone) })
        .accessibilityLabel(markLabel)
        .accessibilityInputLabels([spokenCommand, markLabel])
        .accessibilityValue(priority.map { "\($0.name) priority" } ?? "")
        .accessibilityAddTraits(isDone ? .isSelected : [])
    }

    private var markLabel: String {
        isDone ? String(localized: "Mark as not done") : String(localized: "Mark as done")
    }

    private var spokenCommand: String {
        let title = pageTitle.isEmpty ? String(localized: "Untitled") : pageTitle

        return isDone ? String(localized: "Reopen \(title)") : String(localized: "Complete \(title)")
    }

    private var stroke: Color {
        switch priority {
        case .urgent: return .priorityUrgent
        case .high: return .statusDueSoon
        default: return .borderControl
        }
    }
}

extension PriorityWithoutColor {
    init(_ stored: Int64, isDone: Bool) {
        self.init(stored: stored, isDone: isDone, color: PagePriority(stored: stored)?.textColor ?? .textPrimary)
    }
}

/// The room a row's checkbox or select circle takes: 44 points, or more once the title's first line
/// is taller than that leaves room for, so the mark stays centred on that line at every text size.
private struct CheckboxSlot: ViewModifier {
    /// Matches the space a comfortable row keeps above its title.
    private static let lineInset: CGFloat = 12
    private static let sideInset: CGFloat = 6

    /// The select circle's size, so the slot is one width whichever mark is in it.
    @ScaledMetric(relativeTo: .callout) private var widestMark: CGFloat = 21

    func body(content: Content) -> some View {
        ZStack {
            Text(verbatim: " ")
                .font(.pkBodyMedium)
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
            .symbolSize(21, beside: .callout)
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

/// One page in the list, without its checkbox — see `CompletionToggle`.
struct PageRow: View {
    let page: PageSummary
    /// On in the date views, where rows from every folder sit together; off inside a folder.
    var showsFolder = false
    /// The list's one amber date, from `RowDateTone.nextDueTodayId`.
    var isNextDue = false
    /// Makes the date a menu of days to send the page to. Nil in select mode, where a tap selects.
    var dateActions: Binding<PageActionState>? = nil

    @Environment(SettingsStore.self) private var settings
    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(\.dynamicTypeSize) private var typeSize

    private var isDone: Bool { page.status == "done" }
    private var displayTitle: String { page.title.isEmpty ? String(localized: "Untitled") : page.title }

    var body: some View {
        let stacksDate = typeSize.isAccessibilitySize
        let titleLine = AnyLayout.titleAndDate(at: typeSize)
        VStack(alignment: .leading, spacing: 3) {
            titleLine {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    PriorityWithoutColor(page.priority, isDone: isDone)
                    Text(displayTitle)
                        .foregroundStyle(isDone ? Color.textTertiary : Color.textPrimary)
                        .lineLimit(2)
                }
                .font(.pkBodyMedium)
                if !stacksDate {
                    Spacer(minLength: 4)
                }
                if let scheduled = page.scheduledStart {
                    let tone = RowDateTone.row(
                        start: scheduled, isDone: isDone, isNextDue: isNextDue, today: DayLabel.today(now: route.today))
                    let label = ScheduleLabel(iso: scheduled, end: page.scheduledEnd, tone: tone, today: route.today)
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

            if subtitle != nil || hasMarkers {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    if let subtitle {
                        Text(subtitle)
                            .font(.pkBodySm)
                            .foregroundStyle(.textTertiary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    markers
                }
            }
        }
        .padding(.top, 12 + settings.listDensity.rowPadding)
        .padding(.bottom, 11 + settings.listDensity.rowPadding)
    }

    private var subtitle: String? {
        guard settings.listDensity != .compact, let subtitle = page.subtitle, !subtitle.isEmpty else { return nil }

        return subtitle
    }

    private var hasMarkers: Bool {
        page.isRecurring || (showsFolder && folder != nil)
    }

    /// Small marks under the date, so the subtitle keeps the line's width: whether the page
    /// repeats, and in the date views the folder's colour. Tags aren't listed; the page shows them.
    private var markers: some View {
        HStack(spacing: 6) {
            if page.isRecurring {
                Image(systemName: "repeat")
                    .symbolSize(11, weight: .medium, beside: .subheadline)
                    .foregroundStyle(.textTertiary)
                    .accessibilityLabel("Repeats")
            }
            if showsFolder, let folder {
                FolderDot(Color(hex: folder.color) ?? .textDisabled, beside: .subheadline)
                    .accessibilityLabel("In \(folder.name)")
            }
        }
    }

    private var folder: Folder? {
        guard let id = page.folderId else { return nil }
        return store.folders.first { $0.id == id }
    }
}

/// A page's date the way the desktop's row prints it, coloured by its `RowDateTone`.
///
/// The stored value is a local wall clock with no zone, parsed with a fixed format and rendered in
/// the reader's own. "Today" and "Tomorrow" are words, and a time today is only its time.
struct ScheduleLabel: View {
    let iso: String
    let tone: RowDateTone

    @Environment(\.dynamicTypeSize) private var typeSize

    /// Any time in the day "Today" names.
    private let today: Date

    /// Parsed once per row: a `DateFormatter` costs about a hundred microseconds, per frame of a scroll.
    private let parsed: Date?
    private let isAllDay: Bool
    private let rangeEnd: Date?

    @MainActor
    init(iso: String, end: String?, tone: RowDateTone, today: Date) {
        self.iso = iso
        self.tone = tone
        self.today = today
        let allDay = !iso.contains("T")
        isAllDay = allDay
        parsed = (allDay ? Self.dayFormatter : Self.instantFormatter).date(from: iso)
        if allDay, let end, !end.contains("T"), end > iso {
            rangeEnd = Self.dayFormatter.date(from: end)
        } else {
            rangeEnd = nil
        }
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
        .font(.pkUISm)
        .foregroundStyle(color)
    }

    var spokenLabel: String {
        tone == .overdue ? String(localized: "Overdue, \(formatted)") : formatted
    }

    // Main-actor isolated, which is what makes a shared `DateFormatter` safe in a `static let`.
    @MainActor private static let dayFormatter = fixedFormat("yyyy-MM-dd")
    @MainActor private static let instantFormatter = fixedFormat("yyyy-MM-dd'T'HH:mm:ss")

    private static func fixedFormat(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = format
        return formatter
    }

    private var color: Color {
        switch tone {
        case .overdue: return .statusOverdue
        case .next: return .textDueSoon
        case .quiet: return .textTertiary
        }
    }

    private var formatted: String {
        guard let parsed else { return iso }
        if let rangeEnd {
            return parsed.formatted(.gregorianDay.month(.abbreviated).day()) + " – "
                + rangeEnd.formatted(.gregorianDay.month(.abbreviated).day())
        }
        let calendar = Calendar.current.withGregorianMonths
        let time = ClockTime.string(parsed)
        let daysAway = calendar.dateComponents(
            [.day], from: calendar.startOfDay(for: today), to: calendar.startOfDay(for: parsed)
        ).day

        switch daysAway {
        case 0: return isAllDay ? String(localized: "Today") : time
        case 1: return isAllDay ? String(localized: "Tomorrow") : String(localized: "Tomorrow \(time)")
        case -1: return isAllDay ? String(localized: "Yesterday") : String(localized: "Yesterday \(time)")
        default: break
        }

        let sameYear = calendar.isDate(parsed, equalTo: today, toGranularity: .year)
        let day =
            sameYear
            ? parsed.formatted(.gregorianDay.month(.abbreviated).day())
            : parsed.formatted(.gregorianDay.day().month(.abbreviated).year())
        return isAllDay ? day : "\(day), \(time)"
    }
}
