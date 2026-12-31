import PikosCore
import PikosSupport
import SwiftUI

/// The day columns: an all-day band at the top, an hour grid below.
/// Entries arrive already resolved: real pages and projected occurrences look alike here.
struct CalendarGrid: View {
    let days: [String]
    let entries: [CalendarEntry]
    let now: String
    /// Set for a moment by Today, a new one for each press.
    let nowPing: UUID?
    /// Points per hour before Dynamic Type, from the calendar density setting.
    let hourHeightBase: CGFloat
    let folderColors: [String: Color]
    @Binding var actions: PageActionState
    /// A block is lifted or being drawn, so the finger is busy with it and not turning to another day.
    @Binding var isHoldingBlock: Bool
    let onOpen: (CalendarEntry, PageSource) -> Void
    /// A press on empty grid, let go: the day, the minute it starts, and how long it was dragged
    /// out to, or nil when the finger never left the quarter hour it pressed.
    let onCreate: (String, Int, Int?) -> Void
    let onDrop: (PageFacts, String, Int) -> Void
    let onDropAllDay: (PageFacts, String) -> Void
    /// Where to draw midnight, in the calendar layer's space, while a pinch brings this grid in over
    /// another: the hours stay where they were.
    var midnight: CGFloat?
    let onMidnightMoved: (CGFloat) -> Void

    @State private var stretch: Stretch?
    @State private var allDayExpanded = false
    @State private var gridHeight: CGFloat = .infinity
    @State private var hover: DropHover?
    @State private var allDayHover: String?
    @State private var carry: BlockCarry?
    @State private var hoursFrame: CGRect = .zero
    @State private var allDayFrame: CGRect = .zero
    /// How far the hours are scrolled while a carried block sits at their edge.
    @State private var edgeScroll: CGFloat?
    /// The hours' whole height, its top above the screen once they are scrolled.
    @State private var dayFrame: CGRect = .zero
    /// The top of the hours' scroll view, in the calendar layer's space.
    @State private var hoursTop: CGFloat = 0

    @Environment(\.displayScale) private var displayScale
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(PageDragSession.self) private var drag
    @Environment(Route.self) private var route
    @Environment(\.shellLayout) private var shellLayout
    @Environment(SettingsStore.self) private var settings
    @Environment(WorkspaceStore.self) private var store

    /// A percentage rather than the height itself, because `@ScaledMetric` takes its base from a
    /// literal and the base is a setting.
    @ScaledMetric(relativeTo: .body) private var typeScale: CGFloat = 100

    @ScaledMetric(relativeTo: .caption) private var minimumTextWidth = CalendarBlockView.minimumTextWidth

    private var hourHeight: CGFloat { hourHeightBase * typeScale / 100 }

    private var metrics: CalendarGeometry.Metrics {
        CalendarGeometry.Metrics(hourHeight: hourHeight, collapse: settings.calendarCollapse)
    }

    private var collapse: CalendarGeometry.Collapse { settings.calendarCollapse }

    /// Capped so a fortnight-long holiday does not push the hours off the screen.
    private static let collapsedAllDayRows = 2
    /// The most of the grid's height the all-day pages take once opened, so the hours stay in reach.
    private static let allDayShare: CGFloat = 0.45

    private var hairline: CGFloat { 1 / displayScale }

    var body: some View {
        VStack(spacing: 0) {
            if days.count > 1 {
                dayHeader
            }
            if !allDayBars.isEmpty || isSystemDragging { allDaySection }
            Rectangle().fill(.borderSecondary).frame(height: hairline)
            ScrollViewReader { proxy in
                ScrollView(.vertical) {
                    timedSection
                        .padding(.top, Self.timedTopInset)
                }
                .minimizesShellBar()
                .overlay(alignment: .bottom) {
                    if shellLayout == .single { barFade }
                }
                // Over the hours, not above them: they'd move down under the finger as it set off.
                .overlay(alignment: .top) {
                    if allDayBars.isEmpty, carry?.hasMoved == true {
                        allDaySection
                            .background(.surfacePrimary)
                            .overlay(alignment: .bottom) {
                                Rectangle().fill(.borderSecondary).frame(height: hairline)
                            }
                    }
                }
                .onGeometryChange(for: CGRect.self) { $0.frame(in: Self.space) } action: { hoursFrame = $0 }
                .onGeometryChange(for: CGFloat.self) { $0.frame(in: PinchedLayer.space).minY } action: { hoursTop = $0 }
                .modifier(RemembersTopHour(metrics: metrics, topInset: Self.timedTopInset))
                .modifier(
                    OpensAtHour(
                        marked: route.markedBlock?.hour, remembered: route.calendarTopHour, opening: openingHour,
                        scrolledTo: edgeScroll ?? offsetForMidnight, proxy: proxy,
                        offset: { hour in
                            max(0, metrics.y(atMinute: Double(hour * 60)) - Self.hourLabelClearance)
                                + Self.timedTopInset
                        }))
            }
        }
        .background(.surfacePrimary)
        .overlay(alignment: .topLeading) { carriedCard }
        .coordinateSpace(Self.space)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { gridHeight = $0 }
        .modifier(GridFeedback(isHeld: carry != nil, stretch: stretch, hover: hover, allDayHover: allDayHover))
        .onChange(of: carry) { old, new in
            if (old == nil) != (new == nil) { isHoldingBlock = new != nil }
            if new != nil || old?.hasMoved == true { aim() }
        }
        .onChange(of: stretch != nil) { _, isDrawing in isHoldingBlock = isDrawing }
        .onDisappear { isHoldingBlock = false }
        .task(id: carry?.hasMoved == true) { await scrollAtEdges() }
    }

    /// The hours fade out under the floating bar, which only floats over the grid in the single
    /// layout: a label half under its edge read as clipped ("5 PN").
    private var barFade: some View {
        VStack(spacing: 0) {
            LinearGradient(
                stops: [
                    .init(color: Color.surfacePrimary.opacity(0), location: 0),
                    .init(color: .surfacePrimary, location: 0.6),
                ],
                startPoint: .top, endPoint: .bottom
            )
            .frame(height: ShellBar.clearance + Self.barFadeLead)
            // On down past the bar, or the hours show again under it.
            Color.surfacePrimary
                .frame(height: 0)
                .background(.surfacePrimary, ignoresSafeAreaEdges: .bottom)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    // MARK: - Carrying a block

    private var isSystemDragging: Bool { drag.page != nil && drag.hasMoved }

    private var carriedPage: PageFacts? { drag.page ?? carry?.page }

    @ViewBuilder
    private var carriedCard: some View {
        if let carry, carry.hasMoved {
            PageDragPreview(title: carry.page.title, status: carry.page.pageStatus)
                .shadow(color: .black.opacity(0.14), radius: 10, y: 4)
                .fixedSize()
                .position(x: carry.now.x, y: carry.now.y - Self.cardLift)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    /// Marks where the carried block would land: an hour, a day of the all-day strip, or nowhere.
    private func aim() {
        let carried = carry.flatMap { $0.hasMoved ? $0 : nil }
        let overAllDay = carried.flatMap { allDayTarget(at: $0.now) }
        let overHour = overAllDay == nil ? carried.flatMap(hourTarget) : nil

        if allDayHover != overAllDay { allDayHover = overAllDay }
        if hover != overHour { hover = overHour }
    }

    private func allDayTarget(at point: CGPoint) -> String? {
        allDayFrame.contains(point) ? day(at: point.x, across: allDayFrame) : nil
    }

    private func hourTarget(_ carry: BlockCarry) -> DropHover? {
        guard hoursFrame.contains(carry.now), let day = day(at: carry.now.x, across: dayFrame) else { return nil }

        let top = carry.now.y - (carry.grab ?? 0) - dayFrame.minY
        let isNearest = carry.grab != nil
        let quarter = metrics.hourHeight / 4

        return DropHover(
            day: day, minute: CalendarGeometry.dropMinute(atY: isNearest ? top + quarter / 2 : top, metrics: metrics))
    }

    private func day(at x: CGFloat, across frame: CGRect) -> String? {
        guard x >= frame.minX, x < frame.maxX else { return nil }

        return days[min(Int((x - frame.minX) / frame.width * CGFloat(days.count)), days.count - 1)]
    }

    private func land(_ carry: BlockCarry) {
        let page = carry.page
        if let day = allDayTarget(at: carry.now) {
            let dropped = CalendarGeometry.dropAllDay(
                day: day, previousStart: page.scheduledStart, previousEnd: page.scheduledEnd)
            if dropped.start != page.scheduledStart { onDropAllDay(page, day) }
        } else if let target = hourTarget(carry) {
            let dropped = CalendarGeometry.dropSchedule(
                day: target.day, minute: target.minute, previousStart: page.scheduledStart,
                previousEnd: page.scheduledEnd)
            if dropped.start != page.scheduledStart { onDrop(page, target.day, target.minute) }
        }
    }

    /// Scrolls the hours while a carried block is held at their top or foot, faster the nearer the edge.
    private func scrollAtEdges() async {
        guard carry?.hasMoved == true else {
            edgeScroll = nil
            return
        }

        while !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(16))
            guard let carry, hover != nil else { continue }

            let step = edgeStep(for: carry)
            guard step != 0 else { continue }

            let offset = hoursFrame.minY + Self.timedTopInset - dayFrame.minY
            let furthest = max(0, dayFrame.height + Self.timedTopInset + ShellBar.clearance - hoursFrame.height)
            edgeScroll = min(max(0, offset + step), furthest)
            aim()
        }
    }

    /// Only once the finger has gone towards the edge, so a block lifted beside it stays put.
    private func edgeStep(for carry: BlockCarry) -> CGFloat {
        let topEdge = max(hoursFrame.minY, allDayFrame.maxY)
        let top = topEdge + Self.edgeZone - carry.now.y
        let foot = carry.now.y - (hoursFrame.maxY - ShellBar.clearance - Self.edgeZone)
        let travelled = carry.now.y - carry.start.y

        if top > 0, travelled < -Self.edgeTravel { return -min(top, Self.edgeZone) / Self.edgeZone * Self.fastestScroll }
        if foot > 0, travelled > Self.edgeTravel { return min(foot, Self.edgeZone) / Self.edgeZone * Self.fastestScroll }
        return 0
    }

    // MARK: - Header

    private var dayHeader: some View {
        HStack(spacing: 0) {
            Spacer().frame(width: Self.gutterWidth, height: 1)
            ForEach(Array(days.enumerated()), id: \.element) { index, day in
                HStack(spacing: 4) {
                    Text(Self.weekdayLabel(day))
                    Text(DayLabel.number(day)).monospacedDigit()
                }
                .sectionLabelStyle(isToday(day) ? .textAction : .textSecondary)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 9)
                .overlay(alignment: .leading) {
                    if index > 0 { Rectangle().fill(.borderSubtle).frame(width: hairline) }
                }
                .minimumScaleFactor(0.7)
                .lineLimit(1)
                .accessibilityElement(children: .combine)
                .accessibilityLabel(Self.accessibleDayLabel(day))
                .accessibilityAddTraits(isToday(day) ? [.isHeader, .isSelected] : .isHeader)
            }
        }
        .overlay(alignment: .bottom) {
            Rectangle().fill(.borderSecondary).frame(height: hairline)
        }
    }

    // MARK: - All day

    /// Keyed by page id, not occurrence: the packer relies on every occurrence of a series sharing
    /// one, so a Mon/Wed/Fri series claims three days in one row rather than a solid block.
    private var allDayBars: [AllDayBar] {
        let pages = entries
            .filter { CalendarGeometry.isAllDay($0.scheduledStart) }
            .map {
                LayoutPage(
                    id: $0.pageId, createdAt: $0.createdAt,
                    scheduledStart: $0.scheduledStart, scheduledEnd: $0.scheduledEnd)
            }
        guard !pages.isEmpty else { return [] }
        return layoutAllDay(pages: pages, days: days)
    }

    /// Shown while a page is carried even with no bars, so a timed page has somewhere to become
    /// all-day. Not on the hold itself, which may only be for the block's menu.
    private var allDaySection: some View {
        let bars = allDayBars
        let rowCount = Int(bars.map(\.row).max() ?? 0) + 1
        let shown = allDayExpanded ? rowCount : min(rowCount, Self.collapsedAllDayRows)
        let hidden = rowCount - shown
        let rowsHeight = CGFloat(shown) * metrics.allDayRowHeight
        let height = allDayHeight(rows: shown)
        let hiddenEntries = bars.filter { Int($0.row) >= shown }
            .compactMap { bar in
                CalendarGeometry.covered(by: bar, of: days).first.flatMap { allDayEntry(bar, from: $0) }
            }

        return HStack(alignment: .top, spacing: 0) {
            allDayGutter(hidden: hidden, hiddenEntries: hiddenEntries)

            GeometryReader { geometry in
                let columnWidth = geometry.size.width / CGFloat(max(days.count, 1))
                ZStack(alignment: .topLeading) {
                    ScrollsPast(height: height, contentHeight: rowsHeight) {
                        ZStack(alignment: .topLeading) {
                            ForEach(bars.filter { Int($0.row) < shown }, id: \.self) { bar in
                                allDayBar(bar, columnWidth: columnWidth)
                            }
                        }
                        .frame(width: geometry.size.width, height: rowsHeight, alignment: .topLeading)
                    }
                    if let allDayHover, let index = days.firstIndex(of: allDayHover) {
                        allDayDropGhost(columnWidth: columnWidth, height: height)
                            .offset(x: columnWidth * CGFloat(index))
                    }
                }
                .frame(width: geometry.size.width, height: geometry.size.height, alignment: .topLeading)
                .contentShape(Rectangle())
                .onDrop(
                    of: [PageDragItem.type],
                    delegate: AllDayDropDelegate(
                        drag: drag, days: days, columnWidth: columnWidth, hover: $allDayHover,
                        onDrop: onDropAllDay))
            }
            .frame(height: height)
            .onGeometryChange(for: CGRect.self) { $0.frame(in: Self.space) } action: { allDayFrame = $0 }
        }
        .padding(.vertical, 4)
    }

    /// Ends halfway through a row where there are more to scroll to, so the cut reads as one.
    private func allDayHeight(rows: Int) -> CGFloat {
        let whole = CGFloat(rows) * metrics.allDayRowHeight
        let room = gridHeight * Self.allDayShare
        guard rows > Self.collapsedAllDayRows, whole > room else { return whole }

        let rowsWithRoom = max(CGFloat(Self.collapsedAllDayRows), (room / metrics.allDayRowHeight).rounded(.down))
        return (rowsWithRoom - 0.5) * metrics.allDayRowHeight
    }

    @ViewBuilder
    private func allDayGutter(hidden: Int, hiddenEntries: [CalendarEntry]) -> some View {
        let name = Text("all-day")
            .font(.pkUISm)
            .foregroundStyle(.textTertiary)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
        let canFold = hidden > 0 || allDayExpanded

        Group {
            if canFold {
                // The word is part of the button, which is too small to tap as a count alone.
                Button {
                    withAnimation(reduceMotion ? nil : .pkQuick) { allDayExpanded.toggle() }
                } label: {
                    VStack(alignment: .trailing, spacing: 2) {
                        name
                        Text(allDayExpanded ? "less" : "+\(hidden)")
                            .font(.pkUISm)
                            .foregroundStyle(.textAction)
                            .overlay {
                                Color.clear
                                    .modifier(MarkRing(mark: mark(onAnyOf: hiddenEntries)))
                                    .padding(.horizontal, -5)
                                    .padding(.vertical, -2)
                            }
                    }
                    .padding(.top, 4)
                    .frame(width: Self.gutterWidth - 8, alignment: .trailing)
                    .frame(minHeight: 44, alignment: .top)
                    .contentShape(Rectangle())
                    .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel(allDayExpanded ? "Show fewer all-day pages" : "Show \(hidden) more all-day pages")
            } else {
                name
                    .padding(.top, 4)
                    .frame(width: Self.gutterWidth - 8, alignment: .trailing)
            }
        }
        .padding(.trailing, 8)
    }

    private func allDayBar(_ bar: AllDayBar, columnWidth: CGFloat) -> some View {
        let covered = CalendarGeometry.covered(by: bar, of: days)
        let entry = allDayEntry(bar, from: covered.first ?? "")
        let tint = entry.map(color(for:)) ?? CalendarPalette.unfiled
        let status = entry.map(store.shownStatus) ?? .open
        let block = "\(bar.pageId)-\(bar.startCol)"
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: bar.continuesLeft ? 0 : 3, bottomLeadingRadius: bar.continuesLeft ? 0 : 3,
            bottomTrailingRadius: bar.continuesRight ? 0 : 4, topTrailingRadius: bar.continuesRight ? 0 : 4)

        return HStack(spacing: 5) {
            if let entry, PageFacts(entry).waitsForEarlierDay {
                RepeatMark(size: 11)
            } else if entry != nil {
                TaskCheckboxMark(status: status, stroke: tint, size: 11, beside: .caption)
            }
            Text(entry.map { $0.title.isEmpty ? String(localized: "Untitled") : $0.title } ?? "")
                .font(.system(.caption, weight: .medium))
                .foregroundStyle(.textPrimary)
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.leading, bar.continuesLeft ? 4 : 6)
        .padding(.trailing, 4)
        .frame(
            width: max(columnWidth * CGFloat(bar.span) - 3, 1),
            height: metrics.allDayRowHeight - 3)
        .background {
            shape.fill(.surfacePrimary)
            shape.fill(tint.opacity(0.22))
        }
        .overlay(alignment: .leading) {
            if !bar.continuesLeft { Rectangle().fill(tint).frame(width: 2) }
        }
        .clipShape(shape)
        .modifier(DimsOnceTicked(status: status))
        .pointerHighlight(in: shape)
        .contentShape(.accessibility, Rectangle())
        .pageSource(.block(block))
        .onTapGesture { if let entry { onOpen(entry, .block(block)) } }
        .modifier(HeldBar(entry: entry) { entry in heldBlock(entry, id: block) { _ in nil } })
        .modifier(SpokenAllDayBar(entry: entry, source: .block(block), day: spokenDays(covered), actions: $actions))
        .modifier(MarkRing(mark: entry.flatMap { mark(on: $0) }))
        // Last, or the ring and VoiceOver's outline are drawn around the first row's first day.
        .offset(
            x: columnWidth * CGFloat(bar.startCol) + 1.5,
            y: CGFloat(bar.row) * metrics.allDayRowHeight)
    }

    /// The occurrence a bar stands for. A Mon/Wed/Fri series is three bars sharing one page id, each
    /// with a date and a done state of its own.
    private func allDayEntry(_ bar: AllDayBar, from day: String) -> CalendarEntry? {
        let ofPage = entries.filter { $0.pageId == bar.pageId }
        let onDay = ofPage.first { entry in
            let start = entry.scheduledStart.prefix(10)
            let end = entry.scheduledEnd?.prefix(10) ?? start
            return start <= day && day <= max(start, end)
        }

        return onDay ?? ofPage.first
    }

    private func allDayDropGhost(columnWidth: CGFloat, height: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 4, style: .continuous)
            .fill(.surfaceSelected)
            .overlay(
                RoundedRectangle(cornerRadius: 4, style: .continuous)
                    .strokeBorder(.interactivePrimary, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3])))
            .frame(width: max(columnWidth - 3, 1), height: max(height - 3, 1))
            .offset(x: 1.5)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    // MARK: - Timed

    private var timedSection: some View {
        HStack(alignment: .top, spacing: 0) {
            hourGutter
            GeometryReader { geometry in
                let columnWidth = geometry.size.width / CGFloat(max(days.count, 1))
                ZStack(alignment: .topLeading) {
                    hourLines
                    columnRules(columnWidth: columnWidth)
                    ForEach(Array(days.enumerated()), id: \.element) { index, day in
                        dayColumn(day, index: index, columnWidth: columnWidth)
                    }
                    if collapse.isTopFolded {
                        foldedBand(.top, columnWidth: columnWidth)
                    }
                    if collapse.isBottomFolded {
                        foldedBand(.bottom, columnWidth: columnWidth)
                            .offset(y: metrics.middleEnd)
                    }
                }
            }
            .frame(height: metrics.dayHeight)
            .onGeometryChange(for: CGRect.self) { $0.frame(in: Self.space) } action: { dayFrame = $0 }
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: PinchedLayer.space).minY } action: { onMidnightMoved($0) }
        }
    }

    /// Labels straddle their rule, as the desktop's do, rather than sitting under it.
    private var hourGutter: some View {
        ZStack(alignment: .topTrailing) {
            ForEach(labelledHours, id: \.self) { hour in
                Text(ClockTime.hourLabel(hour))
                    .font(.pkUISm)
                    .monospacedDigit()
                    .foregroundStyle(.textTertiary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .offset(y: metrics.y(atMinute: Double(hour * 60)) - 7)
                    // Every block already says its own time; the labels would only be in VoiceOver's way.
                    .accessibilityHidden(true)
            }
            if collapse.topHour > 0 {
                bandToggle(.top, isFolded: collapse.isTopFolded)
                    .offset(
                        y: collapse.isTopFolded
                            ? (metrics.topBandHeight - Self.foldButtonSize) / 2
                            : metrics.topBandHeight - Self.foldButtonSize - 2)
            }
            if collapse.bottomHour < 24 {
                bandToggle(.bottom, isFolded: collapse.isBottomFolded)
                    .offset(
                        y: collapse.isBottomFolded
                            ? metrics.middleEnd + (metrics.bottomBandHeight - Self.foldButtonSize) / 2
                            : metrics.middleEnd + 2)
            }
        }
        .frame(width: Self.gutterWidth - 8, height: metrics.dayHeight, alignment: .topTrailing)
        .padding(.trailing, 8)
    }

    /// The hours with a label: none inside a folded band, whose edges are labelled by the hours
    /// either side of it.
    private var labelledHours: [Int] {
        (1..<24).filter { hour in
            !(collapse.isTopFolded && hour < collapse.topHour)
                && !(collapse.isBottomFolded && hour > collapse.bottomHour)
        }
    }

    private func bandToggle(_ band: CalendarGeometry.Band, isFolded: Bool) -> some View {
        Button {
            setFolded(band, !isFolded)
        } label: {
            Image(systemName: isFolded ? "rectangle.expand.vertical" : "rectangle.compress.vertical")
                .symbolSize(11, weight: .semibold, beside: .caption2)
                .foregroundStyle(.textTertiary)
                .frame(width: Self.foldButtonSize, height: Self.foldButtonSize)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(
            band == .top
                ? (isFolded ? "Open the early hours" : "Fold the early hours")
                : (isFolded ? "Open the late hours" : "Fold the late hours"))
    }

    private func foldedBand(_ band: CalendarGeometry.Band, columnWidth: CGFloat) -> some View {
        let height = band == .top ? metrics.topBandHeight : metrics.bottomBandHeight
        let range =
            band == .top
            ? "\(ClockTime.hourLabel(0)) – \(ClockTime.hourLabel(collapse.topHour))"
            : "\(ClockTime.hourLabel(collapse.bottomHour)) – \(ClockTime.hourLabel(0))"
        return Button {
            setFolded(band, false)
        } label: {
            ZStack(alignment: .topLeading) {
                Rectangle().fill(.surfaceSecondary.opacity(0.6))
                ForEach(Array(days.enumerated()), id: \.element) { index, day in
                    let folded = foldedEntries(band, on: day)
                    if !folded.isEmpty {
                        Text("+\(folded.count)")
                            .font(.system(.caption2, weight: .semibold))
                            .monospacedDigit()
                            .foregroundStyle(.textSecondary)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Capsule().fill(.surfaceElevated))
                            .modifier(MarkRing(mark: mark(onAnyOf: folded), cornerRadius: 100))
                            .frame(width: columnWidth, height: height)
                            .offset(x: columnWidth * CGFloat(index))
                    }
                }
            }
            .frame(height: height)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: band == .top ? .bottom : .top) {
            Rectangle().fill(.borderSecondary).frame(height: hairline)
        }
        .accessibilityLabel(band == .top ? "Early hours, \(range)" : "Late hours, \(range)")
        .accessibilityValue(Self.hiddenLabel(hiddenCount(band)))
        .accessibilityHint("Opens them")
    }

    private func foldedEntries(_ band: CalendarGeometry.Band, on day: String) -> [CalendarEntry] {
        timedEntries.filter {
            CalendarGeometry.foldedBand(start: $0.scheduledStart, end: $0.scheduledEnd, on: day, metrics: metrics)
                == band
        }
    }

    /// Pages, not marks: one that runs overnight can be folded away on two days.
    private func hiddenCount(_ band: CalendarGeometry.Band) -> Int {
        timedEntries.filter { entry in
            days.contains { day in
                CalendarGeometry.foldedBand(
                    start: entry.scheduledStart, end: entry.scheduledEnd, on: day, metrics: metrics) == band
            }
        }.count
    }

    private static func hiddenLabel(_ count: Int) -> String {
        switch count {
        case 0: return String(localized: "nothing hidden")
        case 1: return String(localized: "1 page hidden")
        default: return String(localized: "\(count) pages hidden")
        }
    }

    private func setFolded(_ band: CalendarGeometry.Band, _ folded: Bool) {
        withAnimation(reduceMotion ? nil : .pkQuick) {
            if band == .top {
                settings.calendarCollapse.topCollapsed = folded
            } else {
                settings.calendarCollapse.bottomCollapsed = folded
            }
        }
    }

    private var hourLines: some View {
        ZStack(alignment: .topLeading) {
            ForEach(labelledHours, id: \.self) { hour in
                Rectangle()
                    .fill(.borderSecondary)
                    .frame(height: hairline)
                    .offset(y: metrics.y(atMinute: Double(hour * 60)))
            }
            // Scrolled to rather than the rules themselves: an hour's label straddles its rule, so
            // a rule at the very top left the label half under the all-day band. Placed by padding,
            // not offset, because scrolling to a view goes by its layout frame.
            ForEach(0..<24, id: \.self) { hour in
                Color.clear
                    .frame(width: 1, height: 1)
                    .padding(.top, max(0, metrics.y(atMinute: Double(hour * 60)) - Self.hourLabelClearance))
                    .id(Self.hourAnchor(hour))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityHidden(true)
    }

    private func columnRules(columnWidth: CGFloat) -> some View {
        ForEach(1..<max(days.count, 1), id: \.self) { index in
            Rectangle()
                .fill(.borderSubtle)
                .frame(width: hairline, height: metrics.dayHeight)
                .offset(x: columnWidth * CGFloat(index))
        }
        .accessibilityHidden(true)
    }

    /// Keyed by occurrence rather than page: two occurrences of one series can share a day.
    private var timedEntries: [CalendarEntry] {
        entries.filter { !CalendarGeometry.isAllDay($0.scheduledStart) }
    }

    private func dayColumn(_ day: String, index: Int, columnWidth: CGFloat) -> some View {
        let timed = timedEntries.filter {
            CalendarGeometry.foldedBand(start: $0.scheduledStart, end: $0.scheduledEnd, on: day, metrics: metrics)
                == nil
        }
        let placed = CalendarGeometry.layOut(
            timed.map {
                LayoutPage(
                    id: $0.key, createdAt: $0.createdAt,
                    scheduledStart: $0.scheduledStart, scheduledEnd: $0.scheduledEnd)
            },
            on: day, columnWidth: columnWidth, metrics: metrics)

        return ZStack(alignment: .topLeading) {
            // The empty grid under the blocks; the blocks take their own presses first.
            Color.clear
                .contentShape(Rectangle())
                .modifier(
                    HoldToDraw(
                        onChange: { start, now in
                            let next = stretched(day: day, from: start, to: now)
                            if stretch != next { stretch = next }
                        },
                        onEnd: { start, now in
                            stretch = nil
                            create(day: day, from: start, to: now)
                        },
                        onCancel: { stretch = nil }))
                .accessibilityHidden(true)

            ForEach(placed, id: \.id) { block in
                if let entry = timed.first(where: { $0.key == block.id }) {
                    let id = "\(day)-\(entry.key)"
                    CalendarBlockView(
                        title: entry.title,
                        // A range does not fit a phone's third of a width; the block's height already shows the end.
                        time: CalendarPalette.timeLabel(
                            start: entry.scheduledStart, end: columnWidth < 150 ? nil : entry.scheduledEnd),
                        tint: color(for: entry),
                        status: store.shownStatus(of: entry),
                        height: block.frame.height,
                        showsText: block.frame.width >= minimumTextWidth,
                        showsCheckbox: !PageFacts(entry).waitsForEarlierDay,
                        isRecurring: entry.isRecurring,
                        squaredTop: block.isContinuationBefore,
                        squaredBottom: block.isContinuationAfter,
                        onToggle: { toggleDone(entry) }
                    )
                    .frame(width: max(block.frame.width - 3, 1), height: block.frame.height)
                    // Without it VoiceOver and the UI tests see the block as the column under it.
                    .contentShape(.accessibility, Rectangle())
                    .contentShape(.interaction, BlockTouchShape(reach: block.touchReach))
                    .pointerHighlight(in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                    .pageSource(.block(id))
                    .onTapGesture { onOpen(entry, .block(id)) }
                    .modifier(
                        heldBlock(entry, id: id) { point in
                            block.isContinuationBefore ? nil : point.y - dayFrame.minY - block.frame.minY
                        })
                    .modifier(MarkRing(mark: mark(on: entry)))
                    .modifier(
                        SpokenCalendarBlock(
                            entry: entry, source: .block(id), day: spokenDays([day]),
                            continuesBefore: block.isContinuationBefore, continuesAfter: block.isContinuationAfter,
                            actions: $actions))
                    .offset(x: block.frame.minX + 1.5, y: block.frame.minY)
                }
            }

            if let offset = CalendarGeometry.nowOffset(now: now, on: day, metrics: metrics) {
                nowIndicator.offset(y: offset)
            }

            if let hover, hover.day == day, let page = carriedPage {
                dropGhost(page, day: day, minute: hover.minute, width: columnWidth)
            }

            if let stretch, stretch.day == day {
                stretchGhost(stretch, width: columnWidth)
            }
        }
        .frame(width: columnWidth, height: metrics.dayHeight, alignment: .topLeading)
        .onDrop(
            of: [PageDragItem.type],
            delegate: GridDropDelegate(
                drag: drag, day: day, metrics: metrics, hover: $hover,
                onDrop: { page, minute in onDrop(page, day, minute) }))
        .modifier(SpokenColumn(day: days.count > 1 ? Self.accessibleDayLabel(day) : nil))
        .padding(.leading, columnWidth * CGFloat(index))
    }

    private func dropGhost(_ page: PageFacts, day: String, minute: Int, width: CGFloat) -> some View {
        let dropped = CalendarGeometry.dropSchedule(
            day: day, minute: minute, previousStart: page.scheduledStart, previousEnd: page.scheduledEnd)
        let length = dropped.end.flatMap(CalendarGeometry.minutesIntoDay).map { $0 - minute } ?? 30
        return HStack(spacing: 6) {
            Text(page.title.isEmpty ? String(localized: "Untitled") : page.title)
                .foregroundStyle(.textPrimary)
                .lineLimit(1)
            Spacer(minLength: 4)
            Text(CalendarPalette.timeLabel(start: dropped.start, end: nil) ?? "")
                .foregroundStyle(.textAction)
                .monospacedDigit()
        }
        .font(.system(.caption, weight: .semibold))
        .padding(.horizontal, 8)
        .padding(.top, 5)
        .frame(
            width: max(width - 3, 1),
            height: max(26, metrics.y(atMinute: Double(minute + length)) - metrics.y(atMinute: Double(minute))),
            alignment: .top)
        .background {
            RoundedRectangle(cornerRadius: 5, style: .continuous).fill(.surfaceElevated)
            RoundedRectangle(cornerRadius: 5, style: .continuous).fill(.surfaceSelected)
        }
        .overlay(
            RoundedRectangle(cornerRadius: 5, style: .continuous)
                .strokeBorder(.interactivePrimary, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3])))
        .offset(x: 1.5, y: metrics.y(atMinute: Double(minute)))
        .allowsHitTesting(false)
    }

    /// Any block can be carried to another hour, a repeating one taking just its own date; a
    /// calendar's page belongs to the calendar.
    private func canLift(_ entry: CalendarEntry) -> Bool {
        !entry.scheduleLocked
    }

    private func heldBlock(_ entry: CalendarEntry, id: String, grab: @escaping (CGPoint) -> CGFloat?) -> HeldBlock {
        HeldBlock(
            page: PageFacts(entry), block: id, canLift: canLift(entry), grab: grab,
            carry: $carry, actions: $actions, onLetGo: land)
    }

    /// A press held on empty grid drops a quarter-hour block there, and the finger then draws it
    /// out. Let go without moving off that quarter, it opens quick add on the slot
    /// with no length, as a plain press always has.
    private func create(day: String, from start: CGPoint, to now: CGPoint) {
        let drawn = stretched(day: day, from: start, to: now)
        let pressed = CalendarGeometry.slotMinute(atY: start.y, metrics: metrics, slotMinutes: 15)
        let isPlainPress = drawn.start == pressed && drawn.end == pressed + 15
        onCreate(day, drawn.start, isPlainPress ? nil : drawn.end - drawn.start)
    }

    private func stretched(day: String, from start: CGPoint, to now: CGPoint) -> Stretch {
        let pressed = CalendarGeometry.slotMinute(atY: start.y, metrics: metrics, slotMinutes: 15)
        let range = CalendarGeometry.stretched(from: pressed, toY: now.y, metrics: metrics)
        return Stretch(day: day, start: range.start, end: range.end)
    }

    private func stretchGhost(_ stretch: Stretch, width: CGFloat) -> some View {
        let start = CalendarGeometry.wallClock(day: stretch.day, minute: stretch.start)
        let end = CalendarGeometry.wallClock(day: stretch.day, minute: min(stretch.end, 24 * 60 - 1))
        return Text(CalendarPalette.timeLabel(start: start, end: end) ?? "")
            .font(.system(.caption, weight: .semibold))
            .foregroundStyle(.textAction)
            .monospacedDigit()
            .padding(.horizontal, 8)
            .padding(.top, 5)
            .frame(
                width: max(width - 3, 1),
                height: metrics.y(atMinute: Double(stretch.end)) - metrics.y(atMinute: Double(stretch.start)),
                alignment: .topLeading)
            .background {
                RoundedRectangle(cornerRadius: 5, style: .continuous).fill(.surfaceElevated)
                RoundedRectangle(cornerRadius: 5, style: .continuous).fill(.surfaceSelected)
            }
            .overlay(
                RoundedRectangle(cornerRadius: 5, style: .continuous)
                    .strokeBorder(.interactivePrimary, lineWidth: 1.5))
            .offset(x: 1.5, y: metrics.y(atMinute: Double(stretch.start)))
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    /// The desktop's now line: the interactive teal, under the blocks so it never strikes a title.
    private var nowIndicator: some View {
        Rectangle()
            .fill(.interactivePrimary)
            .frame(height: 1)
            .overlay(alignment: .leading) {
                Circle().fill(.interactivePrimary)
                    .overlay { if let nowPing, !reduceMotion { NowPing().id(nowPing) } }
                    .frame(width: 7, height: 7)
                    .offset(x: -3.5)
            }
            .offset(y: -0.5)
            .accessibilityHidden(true)
    }

    // MARK: - What can be done to one block

    private func mark(on entry: CalendarEntry) -> Route.MarkedBlock? {
        route.markedBlock.flatMap { $0.pageId == entry.key ? $0 : nil }
    }

    /// For a count, which is ringed when the page is one of those it stands for.
    private func mark(onAnyOf entries: [CalendarEntry]) -> Route.MarkedBlock? {
        entries.lazy.compactMap { mark(on: $0) }.first
    }

    private func toggleDone(_ entry: CalendarEntry) {
        Task { await OccurrenceActions.toggleDone(PageFacts(entry), asking: $actions, in: store) }
    }

    private func color(for entry: CalendarEntry) -> Color {
        CalendarPalette.tint(folderId: entry.folderId, colors: folderColors)
    }

    /// The weekdays a block or bar covers, said only where the screen has more than one day.
    private func spokenDays(_ covered: ArraySlice<String>) -> String? {
        guard days.count > 1, let first = covered.first, let last = covered.last else { return nil }

        let start = Self.weekdayName(first)
        return first == last ? start : String(localized: "\(start) to \(Self.weekdayName(last))")
    }

    // MARK: - Constants and labels

    /// Computed, since measuring reads it off the main actor and the type can't be shared between threads.
    nonisolated static var space: NamedCoordinateSpace { .named("Calendar grid") }

    /// From the finger up to the middle of the card, so the fingertip doesn't cover it.
    private static let cardLift: CGFloat = 48
    private static let edgeZone: CGFloat = 56
    private static let edgeTravel: CGFloat = 20
    /// Points a frame at the very edge: about ten hours a second at the standard density.
    private static let fastestScroll: CGFloat = 10
    static let gutterWidth: CGFloat = 52
    private static let barFadeLead: CGFloat = 16
    private static let hourLabelClearance: CGFloat = 12
    private static let timedTopInset: CGFloat = 8
    private static let foldButtonSize: CGFloat = 22
    /// Where the grid opens when today is not on screen, rather than at an empty midnight.
    private static let defaultOpeningHour = 7

    private var offsetForMidnight: CGFloat? {
        midnight.map { max(0, hoursTop + Self.timedTopInset - $0) }
    }

    /// With today on screen, the hour before now, so the first thing seen is the line.
    private var openingHour: Int {
        guard let today = CalendarGeometry.day(of: now), days.contains(today),
            let minute = CalendarGeometry.minutesIntoDay(now)
        else { return Self.defaultOpeningHour }
        return max(0, minute / 60 - 1)
    }

    static func hourAnchor(_ hour: Int) -> String {
        "hour-\(hour)"
    }

    private func isToday(_ day: String) -> Bool {
        CalendarGeometry.day(of: now) == day
    }

    private static func weekdayLabel(_ day: String) -> String {
        guard let date = date(from: day) else { return "" }
        return date.formatted(.dateTime.weekday(.abbreviated))
    }

    private static func weekdayName(_ day: String) -> String {
        date(from: day)?.formatted(.dateTime.weekday(.wide)) ?? day
    }

    private static func accessibleDayLabel(_ day: String) -> String {
        guard let date = date(from: day) else { return day }
        return date.formatted(.gregorianDay.weekday(.wide).month(.wide).day())
    }

    private static func date(from day: String) -> Date? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(
            from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }
}

/// Scrolls only what is taller than its room: a scroll view around rows that fit would cut the ring
/// around a page just added.
private struct ScrollsPast<Content: View>: View {
    let height: CGFloat
    let contentHeight: CGFloat
    @ViewBuilder let content: Content

    var body: some View {
        if contentHeight > height {
            ScrollView(.vertical) { content }
        } else {
            content
        }
    }
}

/// A day's column as a group named by its day, so VoiceOver and Switch Control finish one day before
/// the next. Nil on a grid of one day, which needs no name.
private struct SpokenColumn: ViewModifier {
    let day: String?

    func body(content: Content) -> some View {
        if let day {
            content
                .accessibilityElement(children: .contain)
                .accessibilityLabel(day)
        } else {
            content
        }
    }
}

/// A bar whose page has gone from the entries can't be held.
private struct HeldBar: ViewModifier {
    let entry: CalendarEntry?
    let held: (CalendarEntry) -> HeldBlock

    func body(content: Content) -> some View {
        if let entry {
            content.modifier(held(entry))
        } else {
            content
        }
    }
}

/// A bar whose page has gone from the entries says nothing.
private struct SpokenAllDayBar: ViewModifier {
    let entry: CalendarEntry?
    let source: PageSource
    let day: String?
    @Binding var actions: PageActionState

    func body(content: Content) -> some View {
        if let entry {
            content.modifier(SpokenCalendarBlock(entry: entry, source: source, day: day, actions: $actions))
        } else {
            content.accessibilityHidden(true)
        }
    }
}

/// What the grid's gestures feel like: a thud when a block appears or lifts under a held finger, and
/// a tick for each quarter hour it is drawn or carried across.
private struct GridFeedback: ViewModifier {
    let isHeld: Bool
    let stretch: Stretch?
    let hover: DropHover?
    let allDayHover: String?

    func body(content: Content) -> some View {
        content
            .sensoryFeedback(.impact(weight: .medium), trigger: isHeld) { (_: Bool, new: Bool) in new }
            .sensoryFeedback(.selection, trigger: allDayHover) { (_: String?, new: String?) in new != nil }
            .sensoryFeedback(.impact(weight: .medium), trigger: stretch != nil) { (_: Bool, new: Bool) in new }
            .sensoryFeedback(.selection, trigger: stretch) { (old: Stretch?, new: Stretch?) in old != nil && new != nil }
            .sensoryFeedback(.selection, trigger: hover) { (_: DropHover?, new: DropHover?) in new != nil }
    }
}

/// Records the hour at the top of the grid as the person scrolls. iOS 17 has no scroll geometry
/// to read, so there the grid opens on the hour before now.
private struct RemembersTopHour: ViewModifier {
    let metrics: CalendarGeometry.Metrics
    let topInset: CGFloat
    @Environment(Route.self) private var route

    func body(content: Content) -> some View {
        if #available(iOS 18, *) {
            content.onScrollGeometryChange(for: Int.self) { geometry in
                let offset = geometry.contentOffset.y + geometry.contentInsets.top - topInset
                return max(0, Int((metrics.minute(atY: max(0, offset)) / 60).rounded()))
            } action: { _, hour in
                route.calendarTopHour = hour
            }
        } else {
            content
        }
    }
}

/// Puts the grid at the hour before a block just marked, else at the hour remembered, else at the
/// opening hour, as it appears and again whenever a block is marked or the remembered hour is
/// cleared.
///
/// iOS 18 sets the scroll position itself. A scroll to an hour's anchor, asked for as the grid
/// appeared, went nowhere there, so every grid opened at its first hour: paging to another day
/// lost the hours being read, and the hour before now was never what showed.
struct OpensAtHour: ViewModifier {
    var marked: Int? = nil
    let remembered: Int?
    let opening: Int
    /// An exact place, for a block carried to the edge of the hours or a pinch. Only iOS 18 can.
    var scrolledTo: CGFloat? = nil
    let proxy: ScrollViewProxy
    let offset: (Int) -> CGFloat

    private var beforeMarked: Int? { marked.map { max(0, $0 - 1) } }

    func body(content: Content) -> some View {
        if #available(iOS 18, *) {
            content.modifier(
                PositionsAtHour(
                    beforeMarked: beforeMarked, remembered: remembered, opening: opening, scrolledTo: scrolledTo,
                    offset: offset))
        } else {
            content
                .onAppear {
                    proxy.scrollTo(CalendarGrid.hourAnchor(beforeMarked ?? remembered ?? opening), anchor: .top)
                }
                .onChange(of: beforeMarked) { _, hour in
                    if let hour { proxy.scrollTo(CalendarGrid.hourAnchor(hour), anchor: .top) }
                }
                .onChange(of: remembered == nil) { _, cleared in
                    if cleared { proxy.scrollTo(CalendarGrid.hourAnchor(opening), anchor: .top) }
                }
        }
    }
}

@available(iOS 18, *)
private struct PositionsAtHour: ViewModifier {
    let beforeMarked: Int?
    let remembered: Int?
    let opening: Int
    let scrolledTo: CGFloat?
    let offset: (Int) -> CGFloat
    @State private var position = ScrollPosition()

    func body(content: Content) -> some View {
        content
            .scrollPosition($position)
            .onAppear { position.scrollTo(y: offset(beforeMarked ?? remembered ?? opening)) }
            .onChange(of: beforeMarked) { _, hour in
                if let hour { position.scrollTo(y: offset(hour)) }
            }
            .onChange(of: scrolledTo) { _, y in
                if let y { position.scrollTo(y: y) }
            }
            .onChange(of: remembered == nil) { _, cleared in
                if cleared { position.scrollTo(y: offset(opening)) }
            }
    }
}

/// The desktop's ring around a block just added or jumped to, or the count it's folded into: the interactive teal inside the block's
/// edge, pulsed twice. Under Reduce Motion it holds, then fades.
private struct MarkRing: ViewModifier {
    let mark: Route.MarkedBlock?
    var cornerRadius: CGFloat = 4

    func body(content: Content) -> some View {
        content.overlay {
            if let mark {
                Ring(cornerRadius: cornerRadius).id(mark.id)
            }
        }
    }

    private struct Ring: View {
        let cornerRadius: CGFloat

        @Environment(\.accessibilityReduceMotion) private var reduceMotion
        @State private var hasAppeared = false

        private static let length: TimeInterval = 0.9
        private static let curve = UnitCurve.bezier(
            startControlPoint: UnitPoint(x: PikosMotion.easeOut.x1, y: PikosMotion.easeOut.y1),
            endControlPoint: UnitPoint(x: PikosMotion.easeOut.x2, y: PikosMotion.easeOut.y2))

        private struct Pulse {
            var opacity = 0.0
            var scale = 1.06
        }

        var body: some View {
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .strokeBorder(.interactivePrimary.opacity(0.65), lineWidth: 2)
                .keyframeAnimator(initialValue: Pulse(), trigger: hasAppeared) { [reduceMotion] ring, pulse in
                    ring.opacity(pulse.opacity).scaleEffect(reduceMotion ? 1 : pulse.scale)
                } keyframes: { _ in
                    KeyframeTrack(\.opacity) {
                        if reduceMotion {
                            MoveKeyframe(1)
                            LinearKeyframe(1, duration: Self.length * 0.6)
                            LinearKeyframe(0, duration: Self.length * 0.4, timingCurve: Self.curve)
                        } else {
                            LinearKeyframe(1, duration: Self.length * 0.18, timingCurve: Self.curve)
                            LinearKeyframe(0.35, duration: Self.length * 0.22, timingCurve: Self.curve)
                            LinearKeyframe(1, duration: Self.length * 0.18, timingCurve: Self.curve)
                            LinearKeyframe(0, duration: Self.length * 0.42, timingCurve: Self.curve)
                        }
                    }
                    KeyframeTrack(\.scale) {
                        LinearKeyframe(1, duration: Self.length * 0.18, timingCurve: Self.curve)
                    }
                }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
                .onAppear {
                    hasAppeared = true
                    FeedbackRecord.note("ring", in: .moved)
                }
        }
    }
}

/// One ripple out of the now dot, for Today, so the eye finds now without hunting.
private struct NowPing: View {
    @State private var hasSpread = false

    var body: some View {
        Circle()
            .fill(.interactivePrimary)
            .scaleEffect(hasSpread ? 3 : 1)
            .opacity(hasSpread ? 0 : 0.5)
            .onAppear {
                withAnimation(.desktop(0.9)) { hasSpread = true }
                FeedbackRecord.note("now", in: .moved)
            }
    }
}

private struct Stretch: Equatable {
    let day: String
    let start: Int
    let end: Int
}

private struct DropHover: Equatable {
    let day: String
    let minute: Int
}

/// One day column as a drop target, in its own coordinates, so the scroll offset never enters into it.
private struct GridDropDelegate: DropDelegate {
    let drag: PageDragSession
    let day: String
    let metrics: CalendarGeometry.Metrics
    @Binding var hover: DropHover?
    let onDrop: (PageFacts, Int) -> Void

    func validateDrop(info: DropInfo) -> Bool {
        drag.candidate != nil && info.hasItemsConforming(to: [PageDragItem.type])
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        drag.beat()
        let minute = CalendarGeometry.dropMinute(atY: info.location.y, metrics: metrics)
        let next = DropHover(day: day, minute: minute)
        if hover != next { hover = next }
        return DropProposal(operation: .move)
    }

    func dropExited(info: DropInfo) {
        if hover?.day == day { hover = nil }
    }

    func performDrop(info: DropInfo) -> Bool {
        guard let minute = hover?.minute else { return false }
        hover = nil
        return drag.land(info) { page in onDrop(page, minute) }
    }
}

/// The all-day strip as one drop target across every day, the day read from where the finger is.
private struct AllDayDropDelegate: DropDelegate {
    let drag: PageDragSession
    let days: [String]
    let columnWidth: CGFloat
    @Binding var hover: String?
    let onDrop: (PageFacts, String) -> Void

    func validateDrop(info: DropInfo) -> Bool {
        drag.candidate != nil && info.hasItemsConforming(to: [PageDragItem.type])
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        drag.beat()
        let next = day(at: info.location.x)
        if hover != next { hover = next }
        return DropProposal(operation: .move)
    }

    func dropExited(info: DropInfo) {
        hover = nil
    }

    func performDrop(info: DropInfo) -> Bool {
        guard let day = hover else { return false }
        hover = nil
        return drag.land(info) { page in onDrop(page, day) }
    }

    private func day(at x: CGFloat) -> String? {
        guard columnWidth > 0, !days.isEmpty else { return nil }
        let index = min(max(0, Int(x / columnWidth)), days.count - 1)
        return days[index]
    }
}
