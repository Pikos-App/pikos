import CoreGraphics
import Foundation
import PikosCore

/// Turning a wall-clock schedule into a position in a day column.
///
/// The shared Rust decides structure (which cascade column a timed event occupies, which row and
/// span an all-day bar gets) and deliberately stops there: pixel mapping encodes one renderer's
/// font metrics and row heights, so inheriting the desktop's would be a bug dressed as reuse.
///
/// Everything here is string arithmetic on wall-clock values, with no `DateFormatter` and no
/// `Calendar`. A formatter costs about a hundred microseconds per block per frame, and these
/// values are wall clocks: routing them through a type that carries a time zone is how an event
/// lands an hour out twice a year.
public enum CalendarGeometry {

    /// How tall an hour is, and the floors that keep short events legible.
    ///
    /// Not the desktop's numbers: its 64px hour makes a 15-minute slot 16px, well under the 44pt a
    /// finger needs. A taller hour tall enough to tap would put barely six hours on a phone, so
    /// short events keep their true position and gain a minimum height where there's room for one.
    public struct Metrics: Equatable, Sendable {
        public var hourHeight: CGFloat
        /// What a short timed block grows to where nothing starts under it.
        public var minBlockHeight: CGFloat
        /// Pitch of one row in the all-day section.
        public var allDayRowHeight: CGFloat
        /// The early and late hours folded into bands, or none.
        public var collapse: Collapse

        public init(
            hourHeight: CGFloat = 64,
            minBlockHeight: CGFloat = 22,
            allDayRowHeight: CGFloat = 24,
            collapse: Collapse = .none
        ) {
            self.hourHeight = hourHeight
            self.minBlockHeight = minBlockHeight
            self.allDayRowHeight = allDayRowHeight
            self.collapse = collapse
        }

        /// How tall the early hours are drawn: a band when folded, their hours when open.
        public var topBandHeight: CGFloat {
            collapse.isTopFolded ? Collapse.bandHeight : CGFloat(collapse.topHour) * hourHeight
        }

        /// Where the hours between the bands end.
        public var middleEnd: CGFloat {
            topBandHeight + CGFloat(collapse.bottomHour - collapse.topHour) * hourHeight
        }

        public var bottomBandHeight: CGFloat {
            collapse.isBottomFolded ? Collapse.bandHeight : CGFloat(24 - collapse.bottomHour) * hourHeight
        }

        public var dayHeight: CGFloat { middleEnd + bottomBandHeight }

        /// Where a minute of the day sits. Inside a folded band its hours are pressed into the band;
        /// everywhere else an hour is `hourHeight` tall, as the desktop's `mapHourToY` has it.
        public func y(atMinute minute: Double) -> CGFloat {
            let hour = minute / 60
            let top = Double(collapse.topHour)
            let bottom = Double(collapse.bottomHour)
            if hour <= top {
                return collapse.isTopFolded
                    ? CGFloat(hour / max(top, 1)) * topBandHeight : CGFloat(hour) * hourHeight
            }
            if hour >= bottom {
                let past = hour - bottom
                return middleEnd
                    + (collapse.isBottomFolded
                        ? CGFloat(past / max(24 - bottom, 1)) * bottomBandHeight : CGFloat(past) * hourHeight)
            }
            return topBandHeight + CGFloat(hour - top) * hourHeight
        }

        /// The minute at a point down the day: the inverse of `y(atMinute:)`.
        public func minute(atY y: CGFloat) -> Double {
            let top = Double(collapse.topHour)
            let bottom = Double(collapse.bottomHour)
            guard hourHeight > 0 else { return 0 }
            if y <= topBandHeight {
                return collapse.isTopFolded
                    ? Double(y / max(topBandHeight, 1)) * top * 60 : Double(y / hourHeight) * 60
            }
            if y >= middleEnd {
                let into = Double(y - middleEnd)
                let hours =
                    collapse.isBottomFolded
                    ? into / Double(max(bottomBandHeight, 1)) * (24 - bottom) : into / Double(hourHeight)
                return min(24 * 60, (bottom + hours) * 60)
            }
            return (top + Double((y - topBandHeight) / hourHeight)) * 60
        }
    }

    /// The early and late hours, folded into bands so the day opens on the hours that get used,
    /// as the desktop folds them (`DEFAULT_COLLAPSE_CONFIG`, `buildCollapseGeometry`).
    public struct Collapse: Equatable, Sendable {
        /// The early band covers midnight up to this hour.
        public var topHour: Int
        /// The late band covers this hour up to midnight.
        public var bottomHour: Int
        public var topCollapsed: Bool
        public var bottomCollapsed: Bool

        /// The desktop's band height.
        public static let bandHeight: CGFloat = 40
        /// Nothing folded: every hour its full height.
        public static let none = Collapse(topHour: 0, bottomHour: 24, topCollapsed: false, bottomCollapsed: false)
        public static let earliestTopHour = 1
        public static let latestTopHour = 12
        public static let earliestBottomHour = 12
        public static let latestBottomHour = 23

        public init(topHour: Int, bottomHour: Int, topCollapsed: Bool, bottomCollapsed: Bool) {
            self.topHour = min(max(topHour, 0), 23)
            self.bottomHour = min(max(bottomHour, self.topHour + 1), 24)
            self.topCollapsed = topCollapsed
            self.bottomCollapsed = bottomCollapsed
        }

        /// A band with no hours in it can't fold.
        public var isTopFolded: Bool { topCollapsed && topHour > 0 }
        public var isBottomFolded: Bool { bottomCollapsed && bottomHour < 24 }
    }

    /// The folded band a timed block lies wholly inside, if any. Such a block is not drawn; its band
    /// says how many it holds, as the desktop's `+N more` does.
    public enum Band: Sendable {
        case top, bottom
    }

    public static func foldedBand(start: String, end: String?, on day: String, metrics: Metrics) -> Band? {
        guard let span = minuteSpan(start: start, end: end, on: day) else { return nil }
        let collapse = metrics.collapse
        if collapse.isTopFolded, span.end <= collapse.topHour * 60, span.start < collapse.topHour * 60 {
            return .top
        }
        if collapse.isBottomFolded, span.start >= collapse.bottomHour * 60 { return .bottom }
        return nil
    }

    // MARK: - Reading wall-clock strings

    /// The `YYYY-MM-DD` part of a wall-clock string, or nil for anything too short to be a date.
    /// Zero-padded ISO dates compare correctly as strings, the property the Rust all-day packer also
    /// relies on.
    public static func day(of iso: String) -> String? {
        iso.count >= 10 ? String(iso.prefix(10)) : nil
    }

    /// True when the value carries no time — an all-day schedule.
    public static func isAllDay(_ iso: String) -> Bool {
        !iso.contains("T")
    }

    /// Minutes from midnight, for the time half of a wall-clock string. Nil for an all-day value or
    /// anything malformed. Seconds are floored, so a block's top edge never renders below its minute.
    public static func minutesIntoDay(_ iso: String) -> Int? {
        guard iso.count >= 16 else { return nil }
        let characters = Array(iso)
        guard characters[10] == "T", characters[13] == ":" else { return nil }
        guard
            let hour = Int(String(characters[11...12])),
            let minute = Int(String(characters[14...15]))
        else { return nil }
        guard (0...23).contains(hour), (0...59).contains(minute) else { return nil }
        return hour * 60 + minute
    }

    // MARK: - Placing timed blocks

    /// The minutes a page with no end, or a shorter one, takes from its neighbours: the desktop's
    /// `shortestBlockMinutes`.
    static let shortestBlockMinutes = 15

    /// One timed page as a day column draws it, in points from the column's top leading corner.
    public struct PlacedBlock: Equatable, Sendable {
        public var id: String
        public var frame: CGRect
        /// How far above its frame a block shorter than `Metrics.minBlockHeight` still takes a touch,
        /// into empty grid only.
        public var touchReach: CGFloat
        public var isContinuationBefore: Bool
        public var isContinuationAfter: Bool
    }

    /// Every timed page touching `day`, placed so that none covers another.
    ///
    /// Pages share the column's width only when their scheduled times overlap, never because a short
    /// one is drawn taller than its time: a 9:00–9:15 page and a 9:15 one are each full width at every
    /// hour height. So the minimum height gives way instead, and a short block stops where the next
    /// one under it starts.
    public static func layOut(
        _ pages: [LayoutPage], on day: String, columnWidth: CGFloat, metrics: Metrics
    ) -> [PlacedBlock] {
        let timed = timedPages(pages, on: day)

        return place(timed, in: slots(for: timed.map(\.slotInput), columnWidth: columnWidth), metrics: metrics)
    }

    /// The widths a small column folds by.
    public struct FoldWidths: Equatable, Sendable {
        /// The narrowest a lane gets before its pages fold; the first lane never does.
        public var lane: CGFloat
        /// What the count of folded pages takes at the column's trailing edge.
        public var count: CGFloat

        public init(lane: CGFloat, count: CGFloat) {
            self.lane = lane
            self.count = count
        }
    }

    /// Pages folded out of a column whose times connect, and where their "+N" goes.
    public struct FoldedPages: Equatable, Sendable {
        /// In the order they start.
        public var ids: [String]
        public var frame: CGRect
    }

    /// `layOut` for a column too small to give every overlapping page a lane: the lanes that don't fit
    /// fold into counts, which get a strip of their own so they never cover a title. Counts cover only
    /// the pages inside `window`, in points from the top of the day.
    public static func layOutFolding(
        _ pages: [LayoutPage], on day: String, columnWidth: CGFloat, metrics: Metrics,
        widths: FoldWidths, window: ClosedRange<CGFloat>
    ) -> (blocks: [PlacedBlock], folded: [FoldedPages]) {
        let timed = timedPages(pages, on: day)
        let slots = slots(for: timed.map(\.slotInput), columnWidth: columnWidth, foldingBy: widths)
        let foldedIds = Set(zip(timed, slots).filter { $1.isFolded }.map { $0.0.block.pageId })
        let placed = place(timed, in: slots, metrics: metrics)

        var folded: [FoldedPages] = []
        for block in placed where foldedIds.contains(block.id) {
            let top = max(block.frame.minY, window.lowerBound)
            let bottom = min(block.frame.maxY, window.upperBound)
            guard top < bottom else { continue }

            let frame = CGRect(x: block.frame.minX, y: top, width: block.frame.width, height: bottom - top)
            if let last = folded.last, top < last.frame.maxY {
                folded[folded.count - 1] = FoldedPages(ids: last.ids + [block.id], frame: last.frame.union(frame))
            } else {
                folded.append(FoldedPages(ids: [block.id], frame: frame))
            }
        }

        return (placed.filter { !foldedIds.contains($0.id) }, folded)
    }

    /// A page touching the day, with its Rust block and the minutes it covers.
    private struct TimedPage {
        var block: TimedBlock
        var span: (start: Int, end: Int)

        var slotInput: SlotInput {
            SlotInput(
                depth: Int(block.cascadeDepth), start: span.start,
                end: max(span.end, span.start + shortestBlockMinutes))
        }
    }

    private static func timedPages(_ pages: [LayoutPage], on day: String) -> [TimedPage] {
        guard !pages.isEmpty else { return [] }

        let pagesById = Dictionary(pages.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })

        return layoutTimedDay(
            pages: pages, day: day, shortestBlockMinutes: Double(shortestBlockMinutes)
        ).compactMap { block in
            guard let page = pagesById[block.pageId], let start = page.scheduledStart,
                let span = minuteSpan(start: start, end: page.scheduledEnd, on: day)
            else { return nil }
            return TimedPage(block: block, span: span)
        }
    }

    /// Each page at its time in its slot, from the top of the day down.
    private static func place(_ timed: [TimedPage], in slots: [Slot], metrics: Metrics) -> [PlacedBlock] {
        let edges = timed.map { drawnEdges(of: $0.span, metrics: metrics) }

        var placed: [PlacedBlock] = []
        for index in timed.indices.sorted(by: { (edges[$0].top, $0) < (edges[$1].top, $1) }) {
            let slot = slots[index]
            let edge = edges[index]
            let ceiling = placed.filter { slot.sharesWidth(with: $0.frame) }.map(\.frame.maxY).max() ?? 0
            let nextTop = edges.indices
                .filter { edges[$0].top > edge.top && slot.sharesWidth(with: slots[$0]) }
                .map { edges[$0].top }.min()

            let floor = nextTop ?? metrics.dayHeight
            let bottom = max(edge.bottom, min(edge.top + metrics.minBlockHeight, floor))
            // A page in the day's last minutes has no room under it, so it rises instead.
            let isAtDayEnd = nextTop == nil && bottom - edge.top < metrics.minBlockHeight
            let top = isAtDayEnd ? min(edge.top, max(ceiling, bottom - metrics.minBlockHeight)) : edge.top

            let block = timed[index].block
            placed.append(
                PlacedBlock(
                    id: block.pageId,
                    frame: CGRect(x: slot.x, y: top, width: slot.width, height: bottom - top),
                    touchReach: max(0, min(metrics.minBlockHeight - (bottom - top), top - ceiling)),
                    isContinuationBefore: block.isContinuationBefore,
                    isContinuationAfter: block.isContinuationAfter))
        }

        return placed
    }

    /// How much of its usual size a block's one line of text and its mark take, so a quarter hour
    /// on a short grid still shows whole letters.
    public static func lineFit(height: CGFloat, fontSize: CGFloat) -> CGFloat {
        min(1, height * 0.9 / fontSize)
    }

    /// The top and bottom of a block at its true length.
    ///
    /// A block running out of a folded band starts at the band's edge, and one running into a band
    /// ends at it, as the desktop draws them: a start pressed into the band would say nothing about
    /// when, and the band already counts what lies inside it.
    private static func drawnEdges(
        of span: (start: Int, end: Int), metrics: Metrics
    ) -> (top: CGFloat, bottom: CGFloat) {
        let collapse = metrics.collapse
        let startsInTopBand = collapse.isTopFolded && span.start < collapse.topHour * 60
        let endsInBottomBand = collapse.isBottomFolded && span.end > collapse.bottomHour * 60
        let top = metrics.y(atMinute: Double(span.start))
        let bottom = metrics.y(atMinute: Double(max(span.start, span.end)))

        return (
            startsInTopBand ? max(top, metrics.topBandHeight - 4) : top,
            endsInBottomBand ? min(bottom, metrics.middleEnd + 4) : bottom
        )
    }

    /// The minutes of `day` a timed event covers, or nil when it doesn't touch the day.
    /// `end` is the stored end; absent means a point in time.
    public static func minuteSpan(start: String, end: String?, on day: String) -> (start: Int, end: Int)? {
        guard let startDay = self.day(of: start) else { return nil }
        let endDay = end.flatMap { self.day(of: $0) }

        let startsBefore = startDay < day
        let endsAfter = (endDay ?? startDay) > day
        guard startsBefore || startDay == day else { return nil }
        guard endsAfter || (endDay ?? startDay) >= day else { return nil }

        let startMinute = startsBefore ? 0 : (minutesIntoDay(start) ?? 0)
        let endMinute: Int
        if endsAfter {
            endMinute = 24 * 60
        } else if let end, let minute = minutesIntoDay(end) {
            endMinute = minute
        } else {
            endMinute = startMinute
        }
        return (startMinute, endMinute)
    }

    /// One timed block as the horizontal layout reads it: its Rust cascade depth and the minutes it
    /// takes from its neighbours.
    struct SlotInput {
        var depth: Int
        var start: Int
        var end: Int
    }

    /// Where a block sits across its day column, in points from the column's leading edge.
    struct Slot: Equatable {
        var x: CGFloat
        var width: CGFloat
        /// In the strip for counts, not a lane.
        var isFolded = false

        /// Lanes that only meet at an edge don't share, whatever a third of the width rounds to.
        func sharesWidth(with other: Slot) -> Bool {
            x + 0.5 < other.x + other.width && other.x + 0.5 < x + width
        }

        func sharesWidth(with frame: CGRect) -> Bool {
            sharesWidth(with: Slot(x: frame.minX, width: frame.width))
        }
    }

    /// The horizontal slot for each block of one day, parallel to `blocks`.
    ///
    /// Overlapping blocks sit side by side in lanes, as Apple's Calendar draws them: each cluster
    /// splits the column into one equal lane per depth it uses. Nothing is drawn over anything, so
    /// every title stays on its own block. A cascade was rejected: three pages within half an hour
    /// piled their titles over the neighbouring blocks, and splitting only close pairs made one day
    /// mix two layouts. Lanes are narrow on a crowded hour in a multi-day view, where a block too
    /// narrow for its title shows its colour alone.
    ///
    /// With `widths`, a cluster whose lanes come out too narrow keeps the leading ones that fit beside
    /// the strip for its count.
    static func slots(
        for blocks: [SlotInput], columnWidth: CGFloat, foldingBy widths: FoldWidths? = nil
    ) -> [Slot] {
        var slots = blocks.map { _ in Slot(x: 0, width: columnWidth) }

        for cluster in overlapClusters(blocks) {
            // Ranked rather than used directly: Rust rounds a page up to the quarter hour, so a cluster here can start below depth 0.
            let depths = Set(cluster.map { blocks[$0].depth }).sorted()
            var laneCount = depths.count
            var lanesWidth = columnWidth
            if let widths, columnWidth / CGFloat(laneCount) < widths.lane, laneCount > 1 {
                lanesWidth = max(columnWidth - widths.count, 0)
                laneCount = min(max(Int(lanesWidth / widths.lane), 1), laneCount - 1)
            }

            let width = lanesWidth / CGFloat(laneCount)
            for index in cluster {
                let lane = depths.firstIndex(of: blocks[index].depth) ?? 0
                slots[index] =
                    lane < laneCount
                    ? Slot(x: width * CGFloat(lane), width: width)
                    : Slot(x: lanesWidth, width: columnWidth - lanesWidth, isFolded: true)
            }
        }
        return slots
    }

    /// Indices of blocks whose minutes connect, each cluster in input order.
    private static func overlapClusters(_ blocks: [SlotInput]) -> [[Int]] {
        let byStart = blocks.indices.sorted { (blocks[$0].start, $0) < (blocks[$1].start, $1) }
        var clusters: [[Int]] = []
        var clusterEnd = 0

        for index in byStart {
            let block = blocks[index]
            if block.start >= clusterEnd || clusters.isEmpty { clusters.append([]) }
            clusters[clusters.count - 1].append(index)
            clusterEnd = max(clusterEnd, block.end)
        }
        return clusters.map { $0.sorted() }
    }

    // MARK: - Touching an empty slot

    /// The minute a touch in a day column lands on, snapped to a slot.
    ///
    /// A press on empty grid means "a page here", at a time somebody would type, so the touch snaps
    /// down to the nearest `slotMinutes`. Down rather than nearest: a finger resting a little below
    /// the 3pm rule meant 3pm. Clamped into the day, so the bottom of the grid yields the last slot
    /// rather than midnight tomorrow.
    public static func slotMinute(
        atY y: CGFloat, metrics: Metrics, slotMinutes: Int = 30
    ) -> Int {
        let slot = max(1, slotMinutes)
        guard metrics.hourHeight > 0 else { return 0 }
        let minute = Int(metrics.minute(atY: y).rounded(.down))
        let snapped = (minute / slot) * slot
        return min(max(0, snapped), 24 * 60 - slot)
    }

    public enum BlockEdge: Sendable {
        case top, bottom
    }

    /// A timed page with one edge dragged to `minute`; `resizeSchedule` in Rust holds the rule.
    public static func resized(
        start: String, end: String?, edge: BlockEdge, toMinute minute: Int
    ) -> (start: String, end: String)? {
        let edge: PikosCore.BlockEdge = edge == .top ? .top : .bottom
        return resizeSchedule(start: start, end: end, edge: edge, minute: Int32(minute))
            .map { ($0.start, $0.end) }
    }

    /// The minutes a new block covers while a finger that pressed at `from` is drawn to `y`;
    /// `stretchNewBlock` in Rust holds the rule.
    public static func stretched(from start: Int, toY y: CGFloat, metrics: Metrics) -> (start: Int, end: Int) {
        guard metrics.hourHeight > 0 else { return (start, start + 15) }
        let range = stretchNewBlock(pressed: Int32(start), reached: metrics.minute(atY: y))
        return (Int(range.start), Int(range.end))
    }

    /// The wall-clock string for a minute of a day, `2026-09-14T15:30:00`; the inverse of
    /// `minutesIntoDay`. Seconds are always zero.
    public static func wallClock(day: String, minute: Int) -> String {
        let clamped = min(max(0, minute), 24 * 60 - 1)
        return String(format: "%@T%02d:%02d:00", day, clamped / 60, clamped % 60)
    }

    // MARK: - All-day bars

    /// The days a bar covers. Empty, not a trap, for a bar laid out for more days than `days` holds.
    public static func covered(by bar: AllDayBar, of days: [String]) -> ArraySlice<String> {
        days.dropFirst(Int(bar.startCol)).prefix(Int(bar.span))
    }

    // MARK: - Dropping a page on a day

    /// The schedule a page dropped at `minute` of `day` takes; `dropSchedule` in Rust holds the rule.
    public static func dropSchedule(
        day: String, minute: Int, previousStart: String?, previousEnd: String?
    ) -> (start: String, end: String?) {
        let dropped = PikosCore.dropSchedule(
            day: day, minute: Int32(minute), previousStart: previousStart, previousEnd: previousEnd)
        return (dropped.start, dropped.end)
    }

    /// The schedule a page dropped on `day`'s all-day strip takes; `dropAllDay` in Rust holds the rule.
    public static func dropAllDay(
        day: String, previousStart: String?, previousEnd: String?
    ) -> (start: String, end: String?) {
        let dropped = PikosCore.dropAllDay(day: day, previousStart: previousStart, previousEnd: previousEnd)
        return (dropped.start, dropped.end)
    }

    /// A position over a whole day's column into a minute, snapped down to the quarter hour.
    public static func dropMinute(atY y: CGFloat, metrics: Metrics) -> Int {
        let minute = Int(metrics.minute(atY: max(0, y)).rounded(.down))
        return min(max(0, (minute / 15) * 15), 24 * 60 - 15)
    }

    /// A position over a window of hours into a minute, snapped down to the quarter hour the
    /// desktop snaps to.
    public static func dropMinute(atY y: CGFloat, firstHour: Int, hourHeight: CGFloat) -> Int {
        guard hourHeight > 0 else { return firstHour * 60 }
        let minute = firstHour * 60 + Int((y / hourHeight * 60).rounded(.down))
        return min(max(0, (minute / 15) * 15), 24 * 60 - 15)
    }

    // MARK: - The now indicator

    /// Where "now" sits in a day column, or nil if that day is not today. Takes both as wall-clock
    /// strings so it is testable without waiting for a particular minute.
    public static func nowOffset(now: String, on day: String, metrics: Metrics) -> CGFloat? {
        guard self.day(of: now) == day, let minute = minutesIntoDay(now) else { return nil }
        return metrics.y(atMinute: Double(minute))
    }
}
