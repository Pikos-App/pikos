import AppIntents
import PikosCore
import PikosSupport
import SwiftUI
import WidgetKit

/// What every widget in the bundle shares: how it opens the workspace, how it draws a page, and
/// how it names a time. One file rather than a copy per widget, since separate rows drift: the ring
/// ends up a different size on the lock screen than on the home screen.

// MARK: - Opening the workspace

enum WidgetWorkspace {
    /// The workspace, read-only, or a thrown error naming why not. `openExisting` never creates a
    /// database and never migrates: a widget that woke before the app has run, or before it has
    /// opened since an update, shows `WidgetList.failureNote` instead of pages.
    static func open() async throws -> ReadOnlyWorkspace {
        let url = try WorkspaceLocation.databaseURL()
        return try await ReadOnlyWorkspace.openExisting(path: url.path)
    }
}

// MARK: - Time

enum WidgetClock {
    /// Now, as the wall-clock string the workspace compares schedules against: `2026-09-14T15:04`.
    /// Built from Gregorian components like `DayLabel.today`, since it is compared to stored strings.
    static func now(_ date: Date = Date(), calendar: Calendar = .current) -> String {
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = calendar.timeZone
        let parts = gregorian.dateComponents([.hour, .minute], from: date)
        let time = String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
        return "\(DayLabel.today(calendar, now: date))T\(time)"
    }

    /// The next hour boundary, when an item can become overdue, for widgets that follow the clock.
    static func nextHour(after date: Date = .now) -> Date {
        Calendar.current.nextDate(
            after: date, matching: DateComponents(minute: 0), matchingPolicy: .nextTime)
            ?? date.addingTimeInterval(3600)
    }
}

/// A page's time of day as an instant, or nil for an all-day page. The stored wall clock is
/// resolved by `StorageTimestamp`, as the app's list does, so a widget and the list never
/// disagree by an hour.
func timeOfDay(_ page: PageSummary) -> Date? {
    guard let start = page.scheduledStart, start.contains("T") else { return nil }
    return StorageTimestamp.wallClock(start)
}

/// The instant a page is scheduled for, all-day pages landing on noon.
func scheduledInstant(_ page: PageSummary) -> Date? {
    page.scheduledStart.flatMap { StorageTimestamp.wallClock($0) }
}

// MARK: - Sample pages

/// Generic pages for a widget that has none of its own to draw yet: its first draw, and the
/// system's widget picker.
enum WidgetSample {
    /// The latest hour that leaves room for three timed pages before midnight.
    private static let latestHour = 21

    static func pages(now: Date = .now) -> [PageSummary] {
        let today = DayLabel.today(now: now)
        let hour = min(Calendar.current.component(.hour, from: now), latestHour)
        func at(_ offset: Int, minute: Int = 0) -> String {
            today + String(format: "T%02d:%02d:00", hour + offset, minute)
        }

        return [
            page("sample-1", String(localized: "Plan the week"), start: today),
            page("sample-2", String(localized: "Reply to messages"), start: at(0), end: at(0, minute: 45)),
            page("sample-3", String(localized: "Go for a walk"), start: at(1), end: at(1, minute: 45)),
            page("sample-4", String(localized: "Make dinner"), start: at(2), end: at(2, minute: 45)),
        ]
    }

    private static func page(_ id: String, _ title: String, start: String, end: String? = nil) -> PageSummary {
        PageSummary(
            id: id, folderId: nil, title: title, subtitle: nil, status: "todo", priority: 0, tags: [],
            sortOrder: 0, scheduledStart: start, scheduledEnd: end, completedAt: nil, parentId: nil,
            createdAt: "", updatedAt: "", isRecurring: false, scheduleLocked: false)
    }
}

// MARK: - Text size

enum WidgetText {
    /// The largest size iOS draws a home-screen widget's text at. Past it iOS still reports the
    /// phone's own size, so without this cap a `@ScaledMetric` outgrows the text it was scaled for.
    static let largest = DynamicTypeSize.xxxLarge
}

// MARK: - Drawing a page

/// What every home-screen widget is drawn on, and the app's debug widget gallery with it: the app's
/// own ground rather than the system's blue-gray fill.
enum WidgetGround {
    static var style: Color { Color(PikosToken.surfacePrimary) }
}

/// The widgets' text colours. Named tokens rather than `.primary` and `.secondary`: a hierarchical
/// style inside a `Link` resolves against the link's tint, which turned every time label teal.
enum WidgetInk {
    static var primary: WidgetInkStyle { WidgetInkStyle(color: Color(PikosToken.textPrimary)) }
    static var secondary: WidgetInkStyle { WidgetInkStyle(color: Color(PikosToken.textTertiary), flattened: 0.7) }
    static var blockDetail: WidgetInkStyle { WidgetInkStyle(color: Color(CalendarBlockColor.detail), flattened: 0.7) }
    static var action: Color { Color(PikosToken.textAction) }
    static var rule: WidgetInkStyle { WidgetInkStyle(color: Color(PikosToken.borderSecondary), flattened: 0.3) }

    /// The colours the app's `ScheduleLabel` gives a date.
    static func date(_ tone: RowDateTone) -> WidgetInkStyle {
        switch tone {
        case .overdue: return WidgetInkStyle(color: Color(PikosToken.statusOverdue))
        case .next: return WidgetInkStyle(color: Color(PikosToken.textDueSoon))
        case .now: return WidgetInkStyle(color: Color(PikosToken.textNow))
        case .quiet: return secondary
        }
    }
}

/// A colour that stays apart from the others on a clear or tinted home screen, where the system paints
/// everything one colour and keeps only its opacity.
struct WidgetInkStyle: ShapeStyle {
    let color: Color
    var flattened = 1.0

    func resolve(in environment: EnvironmentValues) -> Color {
        let isFlattened = environment.widgetRenderingMode == .accented

        return isFlattened ? color.opacity(flattened) : color
    }
}

/// Covers what a calendar block or count is drawn over. On a clear or tinted home screen a fill would be a
/// solid slab, so it cuts a hole instead. Whatever holds it needs a `compositingGroup`, and can't have a
/// `widgetAccentable` view under a patch: the system draws those in a layer the hole doesn't reach.
struct WidgetGroundPatch: View {
    @Environment(\.widgetRenderingMode) private var renderingMode

    var body: some View {
        RoundedRectangle(cornerRadius: 4, style: .continuous)
            .fill(WidgetGround.style)
            .blendMode(renderingMode == .accented ? .destinationOut : .normal)
    }
}

/// The header's plus, the same on every widget.
struct WidgetAddButton: View {
    let destination: URL
    let label: LocalizedStringKey

    var body: some View {
        Link(destination: destination) {
            Image(systemName: "plus.circle.fill")
                .font(.body)
                .foregroundStyle(Brand.accent)
                .widgetAccentable()
        }
        .accessibilityLabel(label)
    }
}

/// The stroke the app's `CompletionToggle` gives the checkbox: violet for urgent, amber for high,
/// and neutral otherwise. Spelled here rather than shared: the app's `PagePriority` lives in the app
/// target, and two colours are cheaper than a third package target.
func ringColor(priority: Int64) -> Color {
    switch priority {
    case 1: return Color(PikosToken.priorityUrgent)
    case 2: return Color(PikosToken.statusDueSoon)
    default: return WidgetInk.secondary.color
    }
}

/// The time left until `end`, to the minute. The `.relative` style counts seconds, which wraps a
/// small widget's headline and keeps it moving while nothing has changed.
func minutesLeft(until end: Date) -> Text {
    if #available(iOS 18.0, *) {
        Text(.now, format: .offset(to: end, allowedFields: [.hour, .minute], sign: .never))
    } else {
        Text(end, style: .relative)
    }
}

/// A page's title, never blank.
func displayTitle(_ page: PageSummary) -> String {
    page.title.isEmpty ? String(localized: "Untitled") : page.title
}

/// One page: a ring that finishes it and a title that opens it.
///
/// The ring is a real button, so a task can be ticked without the app coming to the front. The
/// title opens its page where there is room to aim; on the small size it falls through to the
/// widget's own link, but the ring stays a target of its own.
struct WidgetPageRow: View {
    /// How big a row is drawn. A list of pages is the whole of the List widget, so its rows are
    /// drawn at reading size, its detail at the right edge and its box a target a thumb can find
    /// beside the title's link; the Now widget packs a headline and the day's hours around its rows.
    enum Size {
        case compact
        case list
    }

    let page: PageSummary
    /// Whether the title is its own link to the page.
    var linksToPage = true
    /// What to say beside the title, if anything: a time, a day.
    var detail: String? = nil
    var detailTone = RowDateTone.quiet
    var lineLimit = 1
    var size = Size.compact

    var body: some View {
        let isList = size == .list
        HStack(alignment: .firstTextBaseline, spacing: isList ? 8 : 5) {
            checkbox(isList: isList)

            let title = HStack(alignment: .firstTextBaseline, spacing: 4) {
                if let detail, !isList {
                    detailText(detail, isList: false)
                }
                titleText(isList: isList)
            }
            if linksToPage, let url = URL(string: "pikos://page/\(page.id)") {
                Link(destination: url) { title }
            } else {
                title
            }
            Spacer(minLength: 0)
            if let detail, isList {
                detailText(detail, isList: true)
            }
        }
    }

    private func checkbox(isList: Bool) -> some View {
        let status = page.pageStatus
        return Button(intent: CompletePageIntent(pageId: page.id, done: !status.isClosed)) {
            Image(systemName: TaskSymbol.filled(status))
                .font(isList ? .body : .caption2)
                .foregroundStyle(status.isClosed ? WidgetInk.secondary.color : ringColor(priority: page.priority))
                // Drawn dimmed while the tap is being written, so it reads as working, not ignored.
                .invalidatableContent()
                .frame(minWidth: isList ? 24 : nil, minHeight: isList ? 22 : nil, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(status.isClosed ? "Reopen" : "Mark as done")
    }

    private func titleText(isList: Bool) -> some View {
        let status = page.pageStatus
        return HStack(alignment: .firstTextBaseline, spacing: 3) {
            PriorityWithoutColor(
                stored: page.priority, isClosed: status.isClosed, color: ringColor(priority: page.priority))
            Text(displayTitle(page))
                .strikethrough(status == .done, color: WidgetInk.secondary.color)
                .foregroundStyle(status.isClosed ? WidgetInk.secondary : WidgetInk.primary)
                .lineLimit(lineLimit)
                // A link centres a wrapped label; a row's second line starts under its first.
                .multilineTextAlignment(.leading)
        }
        .font(isList ? .subheadline : .caption)
    }

    private func detailText(_ detail: String, isList: Bool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            LateWithoutColor(tone: detailTone)
            Text(detail)
                .lineLimit(1)
                .fixedSize()
        }
        .font((isList ? Font.footnote : .caption2).monospacedDigit())
        .foregroundStyle(WidgetInk.date(detailTone))
    }
}

/// The sentence a widget shows instead of rows. A broken widget and an empty one look identical,
/// and the usual cause is an App Group that is not configured, so a failure is said.
struct WidgetNote: View {
    let text: LocalizedStringKey

    var body: some View {
        Text(text)
            .font(.caption)
            .foregroundStyle(WidgetInk.secondary)
    }
}

/// The time a page is due, as the short day-and-time the app's rows use. `today` is passed rather
/// than read so an entry rendered after midnight does not disagree with itself about "Today".
func dueLabel(_ page: PageSummary, today: String) -> String? {
    guard let start = page.scheduledStart, let day = CalendarGeometry.day(of: start) else {
        return nil
    }
    let dayLabel = DayLabel.relative(day, today: today)
    guard let clock = ClockTime.string(of: start) else { return dayLabel }
    return day == today ? clock : "\(dayLabel) \(clock)"
}
