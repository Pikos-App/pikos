import PikosCore
import PikosSupport
import SwiftUI

/// The rest of today under the list: the desktop's calendar panel at a third of its size.
///
/// It shows the next few hours. Lifting a page grows it to six so there is room to aim, and
/// dropping on an hour schedules with no picker. With nothing left it shrinks to one line so
/// the list never jumps. Today and Upcoming already are the schedule, so over them it rests
/// out of sight and rises only while a page is lifted. It stays mounted at no height because
/// the drag session never finds a drop target added after the drag began.
struct DayPeek: View {
    @Binding var actions: PageActionState

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(PageDragSession.self) private var drag
    @Environment(\.displayScale) private var displayScale
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Nil until the first read.
    @State private var entries: [CalendarEntry]?
    @State private var hasFailed = false
    /// Bumped by Try again.
    @State private var attempts = 0
    @ScaledMetric(relativeTo: .caption) private var minimumTextWidth = CalendarBlockView.minimumTextWidth
    @State private var headerHeight: CGFloat = 32
    @State private var isOverAllDay = false

    private static let restingHours = 3
    static let droppingHours = 6
    private static let hourHeight: CGFloat = 40
    private static let allDayRowHeight: CGFloat = 36
    private static let metrics = CalendarGeometry.Metrics(hourHeight: hourHeight, minBlockHeight: 20)
    private static let gutter: CGFloat = 50
    private static let gridTopInset: CGFloat = 8
    private static let trayShape = UnevenRoundedRectangle(
        topLeadingRadius: 18, topTrailingRadius: 18, style: .continuous)

    var body: some View {
        TimelineView(.everyMinute) { context in
            content(now: context.date)
        }
        // Fixed hour rows, as on the calendar's grid: past this size the hour labels broke a digit
        // to a line.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        // On the outermost view: a target inside the timeline, or one that only exists once a page
        // is lifted, is never found by the drag session.
        .onDrop(
            of: [PageDragItem.type],
            delegate: PeekDropDelegate(
                drag: drag, hourHeight: Self.hourHeight, allDayHeight: Self.allDayRowHeight,
                allDayTop: { headerHeight },
                firstHour: { Self.firstHour(now: Date(), hours: Self.droppingHours) },
                gridInset: Self.gridTopInset, isOverAllDay: $isOverAllDay,
                onDrop: dropPage, onDropAllDay: dropPageAllDay))
        .onPreferenceChange(PeekHeaderHeight.self) { headerHeight = $0 }
        .task(id: "\(WallClockDay.string(from: Date()))#\(store.dataVersion).\(attempts)") {
            let today = Date()
            let weekOut = Calendar.current.date(byAdding: .day, value: 7, to: today) ?? today
            let loaded = await store.calendarRange(
                from: WallClockDay.string(from: today), to: WallClockDay.string(from: weekOut))
            guard !Task.isCancelled else { return }

            hasFailed = loaded == nil
            if let loaded { entries = loaded }
        }
        .sensoryFeedback(.selection, trigger: drag.hoverMinute) { _, new in new != nil }
        .sensoryFeedback(.selection, trigger: isOverAllDay) { _, new in new }
    }

    @ViewBuilder
    private func content(now: Date) -> some View {
        let day = Timeline(entries: entries ?? [], now: now)
        let isDropping = drag.page != nil
        let hours = isDropping ? Self.droppingHours : Self.restingHours
        let firstHour = Self.firstHour(now: now, hours: hours)
        let isShown = isDropping || !store.scope.isDateGrouped

        VStack(spacing: 0) {
            if isShown {
                VStack(spacing: 0) {
                    header(day: day, isDropping: isDropping)
                    if isDropping {
                        allDayRow
                    }
                    if isDropping || !day.rest.remaining.isEmpty {
                        grid(day: day, firstHour: firstHour, hours: hours)
                    } else if entries != nil {
                        emptyStrip(day: day)
                    } else if hasFailed {
                        unreadStrip
                    } else {
                        unknownStrip
                    }
                }
                .transition(.move(edge: .bottom))
            }
            Color.clear.frame(height: ShellBar.clearance)
        }
        .background {
            if isShown {
                Self.trayShape
                    .fill(.surfaceTertiary)
                    .overlay(Self.trayShape.stroke(.borderSecondary, lineWidth: 1))
                    .ignoresSafeArea(edges: .bottom)
            }
        }
        .animation(reduceMotion ? nil : .pkQuick, value: isDropping)
    }

    // MARK: - Header

    private func header(day: Timeline, isDropping: Bool) -> some View {
        Button {
            route.showWeek(on: Date())
        } label: {
            HStack(spacing: 6) {
                // Not the date: the list's own header already says which day it is.
                Text("Up next")
                    .sectionLabelStyle()
                Spacer(minLength: 8)
                if isDropping {
                    Text("Drop on an hour")
                        .font(.pkUISm)
                        .foregroundStyle(.textAction)
                        .transition(.opacity)
                } else {
                    Text(day.summary)
                        .font(.pkUISm)
                        .foregroundStyle(.textTertiary)
                        .lineLimit(1)
                    Image(systemName: "chevron.right")
                        .symbolSize(10, weight: .semibold, beside: .caption)
                        .foregroundStyle(.textDisabled)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // Without a shape of its own the button reports the whole tray's bounds, hours and all.
        .contentShape(.accessibility, Rectangle())
        .background(
            GeometryReader { proxy in
                Color.clear.preference(key: PeekHeaderHeight.self, value: proxy.size.height)
            })
        .accessibilityLabel(day.summary.isEmpty ? String(localized: "Up next today") : String(localized: "Up next today, \(day.summary)"))
        .accessibilityHint("Opens the calendar")
        .accessibilityIdentifier("Day peek")
    }

    /// Above the hours while a page is carried, as the calendar's all-day strip is, so a timed page
    /// has somewhere to become all-day today.
    private var allDayRow: some View {
        let shape = RoundedRectangle(cornerRadius: 5, style: .continuous)
        return Text("All day today")
            .font(.pkUISm)
            .foregroundStyle(isOverAllDay ? .textAction : .textTertiary)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 10)
            .frame(height: Self.allDayRowHeight - 8)
            .background(shape.fill(isOverAllDay ? .surfaceSelected : .clear))
            .overlay(
                shape.strokeBorder(
                    isOverAllDay ? .interactivePrimary : .borderSecondary,
                    style: StrokeStyle(lineWidth: isOverAllDay ? 1.5 : 1, dash: [4, 3])))
            .padding(.leading, Self.gutter)
            .padding(.trailing, 12)
            .frame(height: Self.allDayRowHeight)
            .accessibilityIdentifier("All day today")
    }

    /// On one line where it fits, on two where it doesn't: a long title gives way before its day does.
    private func emptyStrip(day: Timeline) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { stripWords(day: day) }
            VStack(alignment: .leading, spacing: 2) { stripWords(day: day) }
        }
        .font(.pkBodySm)
        .lineLimit(1)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
    }

    @ViewBuilder
    private func stripWords(day: Timeline) -> some View {
        Text(whatIsLeft(of: day.rest))
            .foregroundStyle(.textSecondary)
        if let next = day.next {
            HStack(spacing: 0) {
                Text("Next: \(next.title)")
                Text(verbatim: ", \(next.when)")
                    .layoutPriority(1)
            }
            .foregroundStyle(.textTertiary)
            .accessibilityElement(children: .combine)
        }
    }

    private func whatIsLeft(of day: UpNextDay) -> String {
        switch day.openAllDayCount {
        case 0: day.hasAnything ? String(localized: "Nothing else today") : String(localized: "Nothing scheduled today")
        case 1: String(localized: "1 all-day page today")
        default: String(localized: "\(day.openAllDayCount) all-day pages today")
        }
    }

    private var unreadStrip: some View {
        HStack(spacing: 8) {
            Text("Couldn’t load today")
                .foregroundStyle(.textSecondary)
            Button {
                attempts += 1
            } label: {
                Text("Try again").touchTargetLabel()
            }
            .touchTargetControl()
            .buttonStyle(.plain)
            .foregroundStyle(.textAction)
        }
        .font(.pkBodySm)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
    }

    /// A line's height with nothing said, since today isn't known yet.
    private var unknownStrip: some View {
        Text(verbatim: " ")
            .font(.pkBodySm)
            .padding(.bottom, 12)
            .accessibilityHidden(true)
    }

    // MARK: - The hours

    private func grid(day: Timeline, firstHour: Int, hours: Int) -> some View {
        let height = CGFloat(hours) * Self.hourHeight
        return GeometryReader { geometry in
            let columnWidth = geometry.size.width - Self.gutter - 12
            ZStack(alignment: .topLeading) {
                // The tap is the hours' own: on the whole grid it gives every block the grid's bounds,
                // so VoiceOver outlines the wrong place.
                hourRules(firstHour: firstHour, hours: hours)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .contentShape(Rectangle())
                    .onTapGesture { route.showWeek(on: Date()) }
                blocks(day: day, firstHour: firstHour, height: height, columnWidth: columnWidth)
                nowLine(day: day, firstHour: firstHour, height: height)
                dropGhost(firstHour: firstHour, columnWidth: columnWidth)
            }
            .padding(.top, Self.gridTopInset)
        }
        .frame(height: height + Self.gridTopInset)
        .clipped()
    }

    private func hourRules(firstHour: Int, hours: Int) -> some View {
        ForEach(0..<hours, id: \.self) { index in
            let y = CGFloat(index) * Self.hourHeight
            ZStack(alignment: .topLeading) {
                Rectangle()
                    .fill(.borderSecondary)
                    .frame(height: 1 / displayScale)
                    .padding(.leading, Self.gutter)
                    .offset(y: y)
                Text(ClockTime.hourLabel(firstHour + index))
                    .font(.pkUISm)
                    .foregroundStyle(.textTertiary)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .frame(width: Self.gutter - 10, alignment: .trailing)
                    .offset(y: y - 7)
            }
        }
        .accessibilityHidden(true)
    }

    private func blocks(day: Timeline, firstHour: Int, height: CGFloat, columnWidth: CGFloat)
        -> some View
    {
        let origin = CGFloat(firstHour) * Self.hourHeight
        let colors = CalendarPalette.folderColors(store.folders)
        let placed = CalendarGeometry.layOut(
            day.rest.timed.map {
                LayoutPage(
                    id: $0.key, createdAt: $0.createdAt,
                    scheduledStart: $0.scheduledStart, scheduledEnd: $0.scheduledEnd)
            },
            on: day.today, columnWidth: columnWidth, metrics: Self.metrics)

        return ForEach(placed, id: \.id) { block in
            let frame = block.frame
            let isInWindow = frame.maxY > origin && frame.minY - origin < height
            if isInWindow, let entry = day.rest.timed.first(where: { $0.key == block.id }) {
                CalendarBlockView(
                    title: entry.title,
                    time: CalendarPalette.timeLabel(start: entry.scheduledStart, end: entry.scheduledEnd),
                    tint: CalendarPalette.tint(folderId: entry.folderId, colors: colors),
                    status: entry.pageStatus,
                    height: frame.height,
                    showsText: frame.width >= minimumTextWidth,
                    showsCheckbox: !PageFacts(entry).waitsForEarlierDay,
                    isRecurring: entry.isRecurring,
                    onToggle: {
                        Task { await OccurrenceActions.toggleDone(PageFacts(entry), asking: $actions, in: store) }
                    }
                )
                .frame(width: max(frame.width, 1), height: frame.height)
                .contentShape(.interaction, BlockTouchShape(reach: block.touchReach))
                .pointerHighlight(in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                .pageSource(.upNext(entry.key))
                .onTapGesture { route.open(page: entry.pageId, from: .upNext(entry.key)) }
                .contextMenu { PageActionsMenu(page: PageFacts(entry), state: $actions) }
                .modifier(SpokenCalendarBlock(entry: entry, source: .upNext(entry.key), actions: $actions))
                .position(
                    x: Self.gutter + frame.minX + max(frame.width, 1) / 2,
                    y: frame.midY - origin)
            }
        }
    }

    @ViewBuilder
    private func nowLine(day: Timeline, firstHour: Int, height: CGFloat) -> some View {
        let y = CGFloat(day.nowMinute - firstHour * 60) / 60 * Self.hourHeight
        if y >= 0, y <= height {
            ZStack(alignment: .leading) {
                Rectangle().fill(.interactivePrimary).frame(height: 1)
                Circle().fill(.interactivePrimary).frame(width: 7, height: 7).offset(x: -3.5)
            }
            .padding(.leading, Self.gutter)
            .offset(y: y - 0.5)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }

    @ViewBuilder
    private func dropGhost(firstHour: Int, columnWidth: CGFloat) -> some View {
        if let minute = drag.hoverMinute, let page = drag.page {
            let y = CGFloat(minute - firstHour * 60) / 60 * Self.hourHeight
            let dropped = CalendarGeometry.dropSchedule(
                day: WallClockDay.string(from: Date()), minute: minute,
                previousStart: page.scheduledStart, previousEnd: page.scheduledEnd)
            let length = dropped.end.flatMap(CalendarGeometry.minutesIntoDay).map { $0 - minute } ?? 30
            let height = max(26, CGFloat(length) / 60 * Self.hourHeight)
            HStack(spacing: 6) {
                Text(page.title.isEmpty ? String(localized: "Untitled") : page.title)
                    .font(.system(.caption, weight: .semibold))
                    .foregroundStyle(.textPrimary)
                    .lineLimit(1)
                Spacer(minLength: 4)
                Text(CalendarPalette.timeLabel(start: dropped.start, end: nil) ?? "")
                    .font(.system(.caption, weight: .semibold))
                    .foregroundStyle(.textAction)
                    .monospacedDigit()
            }
            .padding(.horizontal, 8)
            .frame(width: columnWidth, height: height, alignment: .top)
            .padding(.top, 5)
            .background {
                RoundedRectangle(cornerRadius: 5, style: .continuous).fill(.surfaceElevated)
                RoundedRectangle(cornerRadius: 5, style: .continuous).fill(.surfaceSelected)
            }
            .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
            .overlay(
                RoundedRectangle(cornerRadius: 5, style: .continuous)
                    .strokeBorder(.interactivePrimary, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3])))
            .offset(x: Self.gutter, y: y)
            .animation(reduceMotion ? nil : .snappy(duration: 0.14), value: minute)
            .allowsHitTesting(false)
        }
    }

    private func dropPage(_ page: PageFacts, minute: Int) {
        let dropped = CalendarGeometry.dropSchedule(
            day: WallClockDay.string(from: Date()), minute: minute,
            previousStart: page.scheduledStart, previousEnd: page.scheduledEnd)
        Task {
            await store.move(page, to: dropped.start, end: dropped.end)
        }
    }

    private func dropPageAllDay(_ page: PageFacts) {
        let today = WallClockDay.string(from: Date())
        let dropped = CalendarGeometry.dropAllDay(
            day: today, previousStart: page.scheduledStart, previousEnd: page.scheduledEnd)
        Task {
            await store.move(page, to: dropped.start, end: dropped.end)
        }
    }

    // MARK: - Labels

    /// The window starts at the current hour, pulled back so it never runs past midnight.
    static func firstHour(now: Date, hours: Int) -> Int {
        let hour = Calendar.current.component(.hour, from: now)
        return min(max(0, hour), 24 - hours)
    }

    static func timeLabel(_ minute: Int) -> String {
        ClockTime.string(hour: minute / 60 % 24, minute: minute % 60)
    }
}

/// Today's part of a week of entries, read once per minute.
private struct Timeline {
    let today: String
    let nowMinute: Int
    let rest: UpNextDay
    let summary: String
    /// The first page after today, and when it is.
    let next: (title: String, when: String)?

    @MainActor
    init(entries: [CalendarEntry], now: Date) {
        today = WallClockDay.string(from: now)
        nowMinute = CalendarGeometry.minutesIntoDay(WallClockDay.instant(from: now)) ?? 0
        rest = UpNextDay(entries: entries, today: today, nowMinute: nowMinute)

        let count = rest.remaining.count
        if let start = rest.firstStart, start > nowMinute {
            summary = count == 1
                ? String(localized: "Free until \(DayPeek.timeLabel(start))")
                : String(localized: "\(count) more · next at \(DayPeek.timeLabel(start))")
        } else if count > 0 {
            summary = count == 1 ? String(localized: "1 in progress") : String(localized: "\(count) more today")
        } else {
            summary = ""
        }

        next = rest.next.map { entry in
            let title = entry.title.isEmpty ? String(localized: "Untitled") : entry.title
            return (title, Self.when(entry.scheduledStart))
        }
    }

    @MainActor
    private static func when(_ start: String) -> String {
        guard let date = StorageTimestamp.wallClock(start) else { return "" }

        let day = Calendar.current.isDateInTomorrow(date)
            ? String(localized: "tomorrow") : date.formatted(.dateTime.weekday(.abbreviated))
        return [day, ClockTime.string(of: start)].compactMap { $0 }.joined(separator: " ")
    }
}

private struct PeekHeaderHeight: PreferenceKey {
    static let defaultValue: CGFloat = 32
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

private struct PeekDropDelegate: DropDelegate {
    let drag: PageDragSession
    let hourHeight: CGFloat
    let allDayHeight: CGFloat
    /// Where the all-day row starts inside the peek, read at the moment of each update.
    let allDayTop: () -> CGFloat
    let firstHour: () -> Int
    let gridInset: CGFloat
    @Binding var isOverAllDay: Bool
    let onDrop: (PageFacts, Int) -> Void
    let onDropAllDay: (PageFacts) -> Void

    func validateDrop(info: DropInfo) -> Bool {
        return drag.candidate != nil && info.hasItemsConforming(to: [PageDragItem.type])
    }

    func dropEntered(info: DropInfo) {
        update(info)
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        drag.beat()
        update(info)
        let isOverTarget = drag.hoverMinute != nil || isOverAllDay
        return DropProposal(operation: isOverTarget ? .move : .forbidden)
    }

    func dropExited(info: DropInfo) {
        drag.hoverMinute = nil
        isOverAllDay = false
    }

    func performDrop(info: DropInfo) -> Bool {
        if isOverAllDay {
            isOverAllDay = false
            return drag.land(info) { page in onDropAllDay(page) }
        }
        guard let minute = drag.hoverMinute else { return false }
        return drag.land(info) { page in onDrop(page, minute) }
    }

    /// Over the header or below the last hour is neither all day nor a time, so it clears both.
    private func update(_ info: DropInfo) {
        let rowY = info.location.y - allDayTop()
        let gridY = rowY - allDayHeight - gridInset
        let hours = CGFloat(DayPeek.droppingHours)

        let overAllDay = rowY >= 0 && rowY < allDayHeight
        if isOverAllDay != overAllDay { isOverAllDay = overAllDay }

        guard gridY >= 0, gridY < hours * hourHeight else {
            if drag.hoverMinute != nil { drag.hoverMinute = nil }
            return
        }
        let minute = CalendarGeometry.dropMinute(atY: gridY, firstHour: firstHour(), hourHeight: hourHeight)
        if drag.hoverMinute != minute { drag.hoverMinute = minute }
    }
}
