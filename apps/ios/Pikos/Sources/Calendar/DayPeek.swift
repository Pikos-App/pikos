import PikosCore
import PikosSupport
import SwiftUI

/// The next hours of today, risen under the list while a page is lifted: dropping on one schedules the
/// page with no picker.
///
/// It stays mounted at no height the rest of the time, because the drag session never finds a drop
/// target added after the drag began.
struct DayPeek: View {
    @Environment(WorkspaceStore.self) private var store
    @Environment(PageDragSession.self) private var drag
    @Environment(\.displayScale) private var displayScale
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var entries: [CalendarEntry] = []
    @State private var hasFailed = false
    @ScaledMetric(relativeTo: .caption) private var minimumTextWidth = CalendarBlockView.minimumTextWidth
    @State private var headerHeight: CGFloat = 32
    @State private var isOverAllDay = false

    static let hours = 6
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
                firstHour: { Self.firstHour(now: Date()) },
                gridInset: Self.gridTopInset, isOverAllDay: $isOverAllDay,
                onDrop: dropPage, onDropAllDay: dropPageAllDay))
        .onPreferenceChange(PeekHeaderHeight.self) { headerHeight = $0 }
        .task(id: "\(WallClockDay.string(from: Date()))#\(store.dataVersion)") {
            let today = WallClockDay.string(from: Date())
            let loaded = await store.calendarRange(from: today, to: today)
            guard !Task.isCancelled else { return }

            hasFailed = loaded == nil
            if let loaded { entries = loaded }
        }
        .sensoryFeedback(.selection, trigger: drag.hoverMinute) { _, new in new != nil }
        .sensoryFeedback(.selection, trigger: isOverAllDay) { _, new in new }
    }

    private func content(now: Date) -> some View {
        let isLifted = drag.page != nil

        return VStack(spacing: 0) {
            if isLifted {
                VStack(spacing: 0) {
                    header
                    allDayRow
                    grid(now: now)
                }
                .transition(.move(edge: .bottom))
            }
            Color.clear.frame(height: ShellBar.clearance)
        }
        .background {
            if isLifted {
                Self.trayShape
                    .fill(.surfaceTertiary)
                    .overlay(Self.trayShape.stroke(.borderSecondary, lineWidth: 1))
                    .ignoresSafeArea(edges: .bottom)
            }
        }
        .animation(reduceMotion ? nil : .pkQuick, value: isLifted)
    }

    private var header: some View {
        HStack(spacing: 6) {
            Text("Up next")
                .sectionLabelStyle()
            Spacer(minLength: 8)
            if hasFailed {
                Text("Couldn’t load today")
                    .foregroundStyle(.textSecondary)
            } else {
                Text("Drop on an hour")
                    .foregroundStyle(.textAction)
            }
        }
        .font(.pkUISm)
        .padding(.horizontal, 16)
        .padding(.top, 12)
        .padding(.bottom, 6)
        .background(
            GeometryReader { proxy in
                Color.clear.preference(key: PeekHeaderHeight.self, value: proxy.size.height)
            })
    }

    /// Above the hours, as the calendar's all-day strip is, so a timed page has somewhere to become
    /// all-day today.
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

    // MARK: - The hours

    private func grid(now: Date) -> some View {
        let firstHour = Self.firstHour(now: now)
        let height = CGFloat(Self.hours) * Self.hourHeight

        return GeometryReader { geometry in
            let columnWidth = geometry.size.width - Self.gutter - 12
            ZStack(alignment: .topLeading) {
                hourRules(firstHour: firstHour)
                blocks(
                    today: WallClockDay.string(from: now), firstHour: firstHour, height: height,
                    columnWidth: columnWidth)
                nowLine(now: now, firstHour: firstHour, height: height)
                dropGhost(firstHour: firstHour, columnWidth: columnWidth)
            }
            .padding(.top, Self.gridTopInset)
        }
        .frame(height: height + Self.gridTopInset)
        .clipped()
    }

    private func hourRules(firstHour: Int) -> some View {
        ForEach(0..<Self.hours, id: \.self) { index in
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

    private func blocks(today: String, firstHour: Int, height: CGFloat, columnWidth: CGFloat)
        -> some View
    {
        let origin = CGFloat(firstHour) * Self.hourHeight
        let colors = CalendarPalette.folderColors(store.folders)
        let timed = entries.filter { !CalendarGeometry.isAllDay($0.scheduledStart) }
        let placed = CalendarGeometry.layOut(
            timed.map {
                LayoutPage(
                    id: $0.key, createdAt: $0.createdAt,
                    scheduledStart: $0.scheduledStart, scheduledEnd: $0.scheduledEnd)
            },
            on: today, columnWidth: columnWidth, metrics: Self.metrics)

        return ForEach(placed, id: \.id) { block in
            let frame = block.frame
            let isInWindow = frame.maxY > origin && frame.minY - origin < height
            if isInWindow, let entry = timed.first(where: { $0.key == block.id }) {
                let time = CalendarPalette.timeLabel(start: entry.scheduledStart, end: entry.scheduledEnd)
                CalendarBlockView(
                    title: entry.title,
                    time: time,
                    tint: CalendarPalette.tint(folderId: entry.folderId, colors: colors),
                    status: store.shownStatus(of: entry),
                    height: frame.height,
                    showsText: frame.width >= minimumTextWidth,
                    showsCheckbox: !PageFacts(entry).waitsForEarlierDay,
                    isRecurring: entry.isRecurring
                )
                .frame(width: max(frame.width, 1), height: frame.height)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(BlockSpeech.label(for: entry, day: nil, time: time))
                .position(
                    x: Self.gutter + frame.minX + max(frame.width, 1) / 2,
                    y: frame.midY - origin)
            }
        }
    }

    @ViewBuilder
    private func nowLine(now: Date, firstHour: Int, height: CGFloat) -> some View {
        let nowMinute = CalendarGeometry.minutesIntoDay(WallClockDay.instant(from: now)) ?? 0
        let y = CGFloat(nowMinute - firstHour * 60) / 60 * Self.hourHeight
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

    /// The window starts at the current hour, pulled back so it never runs past midnight.
    private static func firstHour(now: Date) -> Int {
        let hour = Calendar.current.component(.hour, from: now)
        return min(max(0, hour), 24 - hours)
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
        let hours = CGFloat(DayPeek.hours)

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
