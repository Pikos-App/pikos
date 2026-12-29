import AppIntents
import PikosCore
import PikosSupport
import SwiftUI
import WidgetKit

/// One list of pages, chosen in the widget's settings: Today, Upcoming, the Inbox or a folder.
///
/// One widget rather than one per list, since each would show little and earn no home-screen slot.
/// Every row completes in place, and the header adds a page to the list it shows, so a list can be
/// worked without opening the app.
///
/// It keeps the Today widget's kind, so a Today widget already on a home screen becomes this one,
/// set to Today.
///
/// Reads the workspace directly through `ReadOnlyWorkspace` rather than a snapshot the app writes:
/// a widget that waits on the app to refresh a cache is stale exactly when the app hasn't been
/// opened, which is when a widget is most useful. Its two writes are taps, not refreshes; see
/// `CompletePageIntent` for why a write from this process is safe.
struct ListWidget: Widget {
    static let kind = "app.pikos.widget.today"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: Self.kind, intent: ListWidgetIntent.self, provider: ListProvider()) {
            entry in
            ListWidgetView(entry: entry)
                .containerBackground(WidgetGround.style, for: .widget)
        }
        .configurationDisplayName("List")
        .description("Today, Upcoming, your Inbox or a folder. Tick pages off without opening Pikos.")
        .supportedFamilies([
            .systemSmall, .systemMedium, .systemLarge,
            .accessoryInline, .accessoryCircular, .accessoryRectangular,
        ])
    }
}

// MARK: - Choosing the list

struct ListWidgetIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "List"
    static let description = IntentDescription("Choose the list the widget shows.")

    @Parameter(title: "List")
    var list: ListChoice?

    init() {}
}

/// A list the widget can show. Folder ids are prefixed so they can never collide with the views.
struct ListChoice: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "List"
    static let defaultQuery = ListChoiceQuery()

    let id: String
    let name: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)")
    }

    static let today = ListChoice(id: "today", name: String(localized: "Today"))
    static let upcoming = ListChoice(id: "upcoming", name: String(localized: "Upcoming"))
    static let inbox = ListChoice(id: "inbox", name: String(localized: "Inbox"))
    private static let folderPrefix = "folder:"

    static func folder(_ folder: Folder) -> ListChoice {
        ListChoice(id: folderPrefix + folder.id, name: folder.name)
    }

    var source: WidgetList? {
        switch id {
        case Self.today.id: return .today
        case Self.upcoming.id: return .upcoming
        case Self.inbox.id: return .inbox
        default:
            guard id.hasPrefix(Self.folderPrefix) else { return nil }
            return .folder(id: String(id.dropFirst(Self.folderPrefix.count)))
        }
    }

    /// Quick add, holding the words that file a page into this list, or nil when no words can.
    /// A folder token stops at the first character outside `[0-9A-Za-z_]`, so a folder named
    /// with a space or an accent has no plus rather than one that drops pages in the Inbox.
    var addLink: URL? {
        let words: String
        switch id {
        case Self.today.id: words = String(localized: "today") + " "
        case Self.upcoming.id, Self.inbox.id: words = ""
        default:
            guard name.allSatisfy({ ($0.isASCII && ($0.isLetter || $0.isNumber)) || $0 == "_" }) else { return nil }
            words = "~\(name) "
        }
        var components = URLComponents(string: "pikos://quick-add")
        if !words.isEmpty {
            components?.queryItems = [URLQueryItem(name: "text", value: words)]
        }
        return components?.url
    }
}

struct ListChoiceQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [ListChoice] {
        do {
            return try await all().filter { identifiers.contains($0.id) }
        } catch {
            // Leaving a folder out here would turn its widget into Today until the workspace reads again.
            return identifiers.map { id in
                Self.views.first { $0.id == id } ?? ListChoice(id: id, name: String(localized: "Folder"))
            }
        }
    }

    func suggestedEntities() async throws -> [ListChoice] {
        (try? await all()) ?? Self.views
    }

    func defaultResult() async -> ListChoice? {
        .today
    }

    private static let views: [ListChoice] = [.today, .upcoming, .inbox]

    /// The three views, then the folders.
    private func all() async throws -> [ListChoice] {
        let folders = try await WidgetWorkspace.open().listFolders()

        return Self.views + folders.map(ListChoice.folder)
    }
}

// MARK: - Timeline

struct ListEntry: TimelineEntry {
    let date: Date
    let list: ListChoice
    /// Open pages only.
    let pages: [PageSummary]
    let today: String
    /// Set when the workspace could not be read. Shown rather than swallowed: an empty widget and
    /// a broken one look identical otherwise, and the usual cause is an App Group not configured.
    let failure: String?

    func tone(_ page: PageSummary, nextDueId: String? = nil) -> RowDateTone {
        guard let start = page.scheduledStart else { return .quiet }
        return .row(
            start: start, end: page.scheduledEnd, isClosed: page.pageStatus.isClosed, isNextDue: page.id == nextDueId,
            now: WidgetClock.now(date))
    }

    static var placeholder: ListEntry {
        ListEntry(date: .now, list: .today, pages: WidgetSample.pages(), today: DayLabel.today(), failure: nil)
    }
}

struct ListProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> ListEntry {
        .placeholder
    }

    func snapshot(for configuration: ListWidgetIntent, in context: Context) async -> ListEntry {
        let entry = await entry(configuration.list ?? .today)
        let hasNothingToPreview = context.isPreview && entry.pages.isEmpty && entry.failure == nil

        return hasNothingToPreview ? .placeholder : entry
    }

    /// Refreshed at the next hour, which catches a new day; a write anywhere reloads it sooner.
    /// Within the hour, an entry at each start and end turns a page's date to Now and back, and one a
    /// minute after each start moves the amber on to the next page.
    func timeline(for configuration: ListWidgetIntent, in context: Context) async -> Timeline<ListEntry> {
        let first = await entry(configuration.list ?? .today)
        let refresh = WidgetClock.nextHour(after: first.date)
        let starts = first.pages.compactMap(timeOfDay)
        let ends = first.pages.compactMap(\.scheduledEnd).filter { $0.contains("T") }
            .compactMap { StorageTimestamp.wallClock($0) }
        let turns = Set(starts + ends + starts.map { $0.addingTimeInterval(60) })
            .filter { $0 > first.date && $0 < refresh }
        let later = turns.sorted().map {
            ListEntry(date: $0, list: first.list, pages: first.pages, today: first.today, failure: first.failure)
        }

        return Timeline(entries: [first] + later, policy: .after(refresh))
    }

    private func entry(_ list: ListChoice) async -> ListEntry {
        let today = DayLabel.today()
        do {
            let workspace = try await WidgetWorkspace.open()
            let pages = try await list.source?.openPages(in: workspace) ?? []
            return ListEntry(date: .now, list: list, pages: pages, today: today, failure: nil)
        } catch {
            return ListEntry(date: .now, list: list, pages: [], today: today, failure: WidgetList.failureNote(error))
        }
    }
}

// MARK: - Views

struct ListWidgetView: View {
    @Environment(\.widgetFamily) private var widgetFamily
    let entry: ListEntry
    /// Set only by the app's debug widget gallery, which can't set WidgetKit's environment value.
    var family: WidgetFamily? = nil

    var body: some View {
        content.dynamicTypeSize(...WidgetText.largest)
    }

    @ViewBuilder private var content: some View {
        switch family ?? widgetFamily {
        case .accessoryInline:
            InlineView(entry: entry)
        case .accessoryCircular:
            CircularView(entry: entry)
        case .accessoryRectangular:
            RectangularView(entry: entry)
        default:
            HomeScreenView(entry: entry, family: family ?? widgetFamily)
        }
    }
}

// MARK: Home screen

private struct HomeScreenView: View {
    let entry: ListEntry
    let family: WidgetFamily

    /// The most rows shown, since a widget can't scroll; large text fits fewer. One line a row, so the
    /// small size fits as many as the medium; the count in the header says how many more there are.
    private var mostRows: Int {
        switch family {
        case .systemSmall, .systemMedium: 4
        default: 10
        }
    }

    /// "Today" beside a page with no time says nothing in the Today list; an earlier day does.
    private func detail(_ page: PageSummary, tone: RowDateTone) -> String? {
        let isTodayList = entry.list.id == ListChoice.today.id
        let isPlainToday = isTodayList && page.scheduledStart == entry.today
        if family == .systemSmall || isPlainToday { return nil }
        if tone == .now { return String(localized: "Now") }

        return dueLabel(page, today: entry.today)
    }

    private func rows(_ count: Int) -> some View {
        let nextDueId = RowDateTone.nextDueTodayId(in: entry.pages, now: WidgetClock.now(entry.date))

        return VStack(alignment: .leading, spacing: 4) {
            ForEach(entry.pages.prefix(count), id: \.id) { page in
                let tone = entry.tone(page, nextDueId: nextDueId)
                WidgetPageRow(
                    page: page,
                    linksToPage: family != .systemSmall,
                    detail: detail(page, tone: tone),
                    detailTone: tone,
                    size: .list)
            }
            if family == .systemLarge, entry.pages.count > count {
                Text("+\(entry.pages.count - count) more")
                    .font(.caption2)
                    .foregroundStyle(WidgetInk.secondary)
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 4) {
                Text(entry.list.name)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                if !entry.pages.isEmpty {
                    Text("\(entry.pages.count)")
                        .font(.subheadline.weight(.semibold).monospacedDigit())
                        .foregroundStyle(WidgetInk.secondary)
                }
                Spacer(minLength: 4)
                if let add = entry.list.addLink {
                    WidgetAddButton(destination: add, label: "New page in \(entry.list.name)")
                }
            }

            if let failure = entry.failure {
                WidgetNote(text: "\(failure)")
            } else if entry.pages.isEmpty {
                WidgetNote(text: "Nothing open")
            } else {
                ViewThatFits(in: .vertical) {
                    ForEach((1...min(mostRows, entry.pages.count)).reversed(), id: \.self) { count in
                        rows(count)
                    }
                }
            }
        }
        // Not a Spacer, whose spacing costs the small and medium sizes their fourth row.
        .frame(maxHeight: .infinity, alignment: .top)
        .widgetURL(entry.list.source?.link)
    }
}

// MARK: Lock screen

/// When a page is, in the one word or two the lock screen has room for: "Now", its time today, or its day.
private func shortWhen(_ page: PageSummary, in entry: ListEntry) -> String? {
    guard let start = page.scheduledStart, let day = CalendarGeometry.day(of: start) else { return nil }
    if entry.tone(page) == .now { return String(localized: "Now") }

    return day == entry.today ? ClockTime.string(of: start) : DayLabel.relative(day, today: entry.today)
}

/// A failure in the one line beside the clock, where the note is cut at larger text.
struct InlineFailure: View {
    let note: String

    var body: some View {
        ViewThatFits(in: .horizontal) {
            Text(note)
            Text("Open Pikos")
        }
    }
}

/// One line beside the clock: what is next, or that nothing is. Its time comes first, since the end is what
/// a long title cuts.
private struct InlineView: View {
    let entry: ListEntry

    var body: some View {
        Group {
            if let failure = entry.failure {
                InlineFailure(note: failure)
            } else if let next = entry.pages.first {
                if let when = shortWhen(next, in: entry) {
                    Text("\(when) · \(displayTitle(next))")
                } else {
                    Text(displayTitle(next))
                }
            } else {
                Text("Nothing open in \(entry.list.name)")
            }
        }
        .widgetURL(entry.list.source?.link)
    }
}

/// How many pages are open in the list.
private struct CircularView: View {
    let entry: ListEntry

    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: -2) {
                Text(entry.failure == nil ? "\(entry.pages.count)" : "–")
                    .font(.title2.weight(.semibold).monospacedDigit())
                Text(entry.list.name)
                    .font(.caption2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
            }
            // The circle is narrower where the name sits than across its middle.
            .padding(.horizontal, 8)
        }
        .widgetURL(entry.list.source?.link)
        .accessibilityLabel(entry.failure ?? String(localized: "\(entry.list.name), \(entry.pages.count) open"))
    }
}

/// The next two things, with their times. Two, because the heading takes the third line and the
/// lock screen needs it: a bare title beside the clock doesn't say whose it is.
private struct RectangularView: View {
    let entry: ListEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Text(entry.list.name)
                if !entry.pages.isEmpty {
                    Text("\(entry.pages.count)")
                        .foregroundStyle(.secondary)
                }
            }
            .font(.caption.weight(.semibold))

            if let failure = entry.failure {
                Text(failure).font(.caption2).foregroundStyle(.secondary)
            } else if entry.pages.isEmpty {
                Text("Nothing open").font(.caption2).foregroundStyle(.secondary)
            } else {
                ForEach(entry.pages.prefix(2), id: \.id) { page in
                    HStack(spacing: 4) {
                        if let when = shortWhen(page, in: entry) {
                            HStack(spacing: 2) {
                                LateWithoutColor(tone: entry.tone(page))
                                Text(when)
                                    .lineLimit(1)
                                    .fixedSize()
                            }
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.secondary)
                        }
                        Text(displayTitle(page))
                            .font(.caption2)
                            .lineLimit(1)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .widgetURL(entry.list.source?.link)
    }
}
