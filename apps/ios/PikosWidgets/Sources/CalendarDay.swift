import PikosCore
import PikosSupport
import SwiftUI
import WidgetKit

/// The Calendar widget's home-screen sizes: a header, today's all-day pages, then a window of hours
/// from the current one with the timed pages in it.
///
/// The hours are laid out by the app's own code: the Rust assigns each block its column and
/// `CalendarGeometry` places the blocks in lanes, so a day reads the same here as on the
/// calendar. Only the drawing is the widget's, at a size that fits a window of a few hours.
struct CalendarDay: View {
    let entry: NowEntry
    /// The most hours the window shows; see `CalendarHours.hours(in:)`.
    let hours: Int
    /// How many all-day pages get a row before the rest fold into a count.
    let allDayRows: Int
    /// The small size: no hour labels and no summary, so a title has the width to be read.
    var isNarrow = false
    /// The small and medium sizes, which draw crowded hours by the Mac's rules: an hour is never too
    /// short for a quarter hour's title, and pages too narrow to read fold into a count.
    var isTight = true

    @ScaledMetric(relativeTo: .caption) private var rowHeight = CalendarBlockMark.rowHeight

    private var allDay: [PageSummary] { entry.showsAllDay ? entry.untimed : [] }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            header
            if let failure = entry.failure {
                WidgetNote(text: "\(failure)")
                Spacer(minLength: 0)
            } else {
                if !allDay.isEmpty { allDaySection }
                CalendarHours(entry: entry, mostHours: hours, showsLabels: !isNarrow, isTight: isTight)
            }
        }
        .widgetURL(URL(string: "pikos://calendar"))
    }

    private var header: some View {
        HStack(spacing: 4) {
            Text("Today")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(WidgetInk.primary)
            if !isNarrow, let summary {
                Text(summary)
                    .font(.footnote)
                    .foregroundStyle(WidgetInk.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 4)
            if let add = NowLink.add(atHour: nil) {
                WidgetAddButton(destination: add, label: "New page today")
            }
        }
    }

    /// When the next page starts, or that nothing timed is left.
    private var summary: String? {
        guard entry.failure == nil else { return nil }
        if let next = entry.timed.first(where: { (timeOfDay($0) ?? .distantPast) > entry.date }),
            let start = timeOfDay(next)
        {
            return String(localized: "next at \(ClockTime.string(start))")
        }
        return entry.pages.isEmpty ? String(localized: "nothing left") : nil
    }

    private var allDaySection: some View {
        VStack(alignment: .leading, spacing: 3) {
            // A count on a line of its own would cost a tight size an hour.
            HStack(spacing: 6) {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(allDay.prefix(allDayRows), id: \.id) { page in
                        CalendarBlockMark(
                            page: page, tint: blockTint(page, in: entry), time: nil, height: rowHeight)
                            .frame(height: rowHeight)
                    }
                }
                if isTight, hiddenAllDay > 0 {
                    allDayCount(Text("+\(hiddenAllDay)"))
                        .accessibilityLabel("+\(hiddenAllDay) more all day")
                }
            }
            if !isTight, hiddenAllDay > 0 {
                allDayCount(Text("+\(hiddenAllDay) more all day"))
            }
        }
    }

    private var hiddenAllDay: Int { max(allDay.count - allDayRows, 0) }

    private func allDayCount(_ text: Text) -> some View {
        text
            .font(.caption2)
            .foregroundStyle(WidgetInk.secondary)
    }
}

/// The window of hours: an hour line and label for each, the blocks laid over them, and the now
/// line. Each hour's empty space opens quick add at that hour.
private struct CalendarHours: View {
    let entry: NowEntry
    let mostHours: Int
    let showsLabels: Bool
    let isTight: Bool

    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .caption2) private var labelGutter: CGFloat = 40
    /// A title's line and the padding over it.
    @ScaledMetric(relativeTo: .caption) private var minBlockHeight: CGFloat = 18

    // The Mac's `COMPACT_MODE_WIDTH_PX`, `OVERFLOW_MIN_WIDTH_PX` and `TITLE_MIN_WIDTH_PX`.
    @ScaledMetric(relativeTo: .caption) private var minWidthForTime: CGFloat = 100
    @ScaledMetric(relativeTo: .caption) private var minLaneWidth: CGFloat = 60
    @ScaledMetric(relativeTo: .caption) private var minWidthForTitle: CGFloat = 54
    @ScaledMetric(relativeTo: .caption) private var foldedCountWidth: CGFloat = 24

    private var gutterWidth: CGFloat { showsLabels ? labelGutter : 0 }

    /// Fewer than `mostHours` when large text needs it: an hour shorter than a title puts pages an
    /// hour apart in columns too narrow to read.
    private func hours(in height: CGFloat) -> Int {
        if isTight {
            let minHourHeight = max(4 * CalendarBlockMark.smallestTitledHeight, minBlockHeight)

            return min(mostHours, max(Int(height / minHourHeight), 1))
        }

        let isLargeText = typeSize > .large
        guard isLargeText else { return mostHours }

        return min(mostHours, max(Int(height / minBlockHeight), 1))
    }

    var body: some View {
        GeometryReader { proxy in
            let hours = hours(in: proxy.size.height)
            let firstHour = min(Calendar.current.component(.hour, from: entry.date), 24 - hours)
            let hourHeight = proxy.size.height / CGFloat(hours)
            let columnWidth = max(proxy.size.width - gutterWidth, 1)
            let metrics = CalendarGeometry.Metrics(hourHeight: hourHeight, minBlockHeight: minBlockHeight)
            let windowTop = CGFloat(firstHour) * hourHeight

            ZStack(alignment: .topLeading) {
                ForEach(0..<hours, id: \.self) { offset in
                    hourRow(firstHour + offset, height: hourHeight)
                        .offset(y: CGFloat(offset) * hourHeight)
                }

                // Under the blocks, so it never strikes through a title.
                if let now = CalendarGeometry.nowOffset(
                    now: WidgetClock.now(entry.date), on: DayLabel.today(now: entry.date), metrics: metrics)
                {
                    nowLine.offset(x: max(gutterWidth - 3, 0), y: now - windowTop - 3)
                }
                blocks(
                    metrics: metrics, columnWidth: columnWidth,
                    window: windowTop...(windowTop + proxy.size.height))
                    .offset(x: gutterWidth)
            }
            .frame(width: proxy.size.width, height: proxy.size.height, alignment: .topLeading)
            .clipped()
            .compositingGroup()
        }
    }

    private func hourRow(_ hour: Int, height: CGFloat) -> some View {
        HStack(alignment: .top, spacing: showsLabels ? 4 : 0) {
            if showsLabels {
                Text(ClockTime.hourLabel(hour))
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(WidgetInk.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .frame(width: gutterWidth - 4, alignment: .trailing)
                    .offset(y: -1)
            }
            VStack(spacing: 0) {
                Rectangle().fill(WidgetInk.rule).frame(height: 0.5)
                if let add = NowLink.add(atHour: hour) {
                    Link(destination: add) {
                        Color.clear.contentShape(Rectangle())
                    }
                    .accessibilityLabel("New page at \(ClockTime.hourLabel(hour))")
                }
            }
        }
        .frame(height: height, alignment: .top)
    }

    @ViewBuilder
    private func blocks(
        metrics: CalendarGeometry.Metrics, columnWidth: CGFloat, window: ClosedRange<CGFloat>
    ) -> some View {
        let day = DayLabel.today(now: entry.date)
        let timed = entry.timed
        let pages = timed.map {
            LayoutPage(
                id: $0.id, createdAt: $0.createdAt,
                scheduledStart: $0.scheduledStart ?? "", scheduledEnd: $0.scheduledEnd)
        }
        let layout =
            isTight
            ? CalendarGeometry.layOutFolding(
                pages, on: day, columnWidth: columnWidth, metrics: metrics,
                widths: .init(lane: minLaneWidth, count: foldedCountWidth), window: window)
            : (
                blocks: CalendarGeometry.layOut(pages, on: day, columnWidth: columnWidth, metrics: metrics),
                folded: []
            )

        ForEach(layout.blocks, id: \.id) { block in
            // Only the part inside the window, so a title is never out of sight above it or cut by its end.
            let top = max(block.frame.minY, window.lowerBound)
            let height = min(block.frame.maxY, window.upperBound) - top
            if height > 0, let page = timed.first(where: { $0.id == block.id }) {
                let showsTime = !isTight || block.frame.width >= minWidthForTime
                CalendarBlockMark(
                    page: page, tint: blockTint(page, in: entry),
                    time: showsTime
                        ? page.scheduledStart.flatMap {
                            CalendarBlockMark.timeLabel(start: $0, end: page.scheduledEnd)
                        } : nil,
                    height: height, isTight: isTight,
                    hasTitleWidth: !isTight || block.frame.width >= minWidthForTitle)
                    .background { WidgetGroundPatch() }
                    .frame(width: max(block.frame.width - 2, 1), height: height)
                    .offset(x: block.frame.minX, y: top - window.lowerBound)
            }
        }
        ForEach(layout.folded, id: \.ids) { folded in
            FoldedCount(
                titles: folded.ids.compactMap { id in timed.first { $0.id == id }.map(displayTitle) },
                height: folded.frame.height)
                .background { WidgetGroundPatch() }
                .frame(width: max(folded.frame.width - 2, 1), height: folded.frame.height)
                .offset(x: folded.frame.minX, y: folded.frame.minY - window.lowerBound)
        }
    }

    private var nowLine: some View {
        HStack(spacing: 0) {
            Circle().fill(Brand.accent).frame(width: 6, height: 6)
            Rectangle().fill(Brand.accent).frame(height: 1)
        }
    }
}

/// The "+N" for pages with no room of their own. It opens the calendar, which has the room.
private struct FoldedCount: View {
    let titles: [String]
    let height: CGFloat

    @ScaledMetric(relativeTo: .caption2) private var fontSize: CGFloat = 11

    var body: some View {
        if let calendar = URL(string: "pikos://calendar") {
            Link(destination: calendar) {
                Text("+\(titles.count)")
                    .font(.system(size: fontSize * CalendarGeometry.lineFit(height: height, fontSize: fontSize)))
                    .foregroundStyle(WidgetInk.secondary)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background {
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .strokeBorder(WidgetInk.rule, lineWidth: 1)
                    }
            }
            .accessibilityLabel("\(titles.count) more: \(titles.formatted(.list(type: .and, width: .narrow)))")
        }
    }
}

/// One page drawn as the calendar draws a block: its folder colour blended into the ground, a
/// full-strength stripe at the leading edge, and a box that completes it.
struct CalendarBlockMark: View {
    let page: PageSummary
    let tint: Color
    let time: String?
    let height: CGFloat
    /// See `CalendarDay.isTight`.
    var isTight = false
    /// Without it only the checkbox shows.
    var hasTitleWidth = true

    /// An all-day row's height at the default text size.
    static let rowHeight: CGFloat = 22
    /// The shortest block that shows its time under the title.
    @ScaledMetric(relativeTo: .caption) private var timeLineHeight: CGFloat = 34
    @ScaledMetric(relativeTo: .caption) private var boxSize: CGFloat = 16
    @ScaledMetric(relativeTo: .caption) private var titleSize: CGFloat = 12
    /// A block too short for a title this big shows its colour alone.
    private static let smallestTitle: CGFloat = 7
    /// The least height whose letters show whole at `smallestTitle`, which a tight size draws down to.
    static let smallestTitledHeight: CGFloat = 7.25
    private static let topPadding: CGFloat = 3

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let status = page.pageStatus
        let shape = RoundedRectangle(cornerRadius: 4, style: .continuous)
        let fullFit = CalendarGeometry.lineFit(height: height, fontSize: titleSize)
        let lineFit = isTight ? max(fullFit, Self.smallestTitle / titleSize) : fullFit
        let showsText = isTight ? height >= Self.smallestTitledHeight : titleSize * lineFit >= Self.smallestTitle
        let isOneLine = height < titleSize + Self.topPadding

        HStack(alignment: isOneLine ? .center : .top, spacing: 5) {
            if showsText {
                Button(intent: CompletePageIntent(pageId: page.id, done: !status.isClosed)) {
                    Image(systemName: TaskSymbol.filled(status))
                        .font(lineFit < 1 ? .system(size: titleSize * lineFit) : .caption)
                        .foregroundStyle(tint)
                        .invalidatableContent()
                        .frame(width: boxSize, height: isOneLine ? height : boxSize)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(status.isClosed ? "Reopen" : "Mark as done")

                if hasTitleWidth {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(displayTitle(page))
                            .font(
                                lineFit < 1
                                    ? .system(size: titleSize * lineFit, weight: .medium) : .caption.weight(.medium))
                            .foregroundStyle(WidgetInk.primary)
                            .lineLimit(1)
                        if height >= timeLineHeight, let time {
                            Text(time)
                                .font(.caption2)
                                .foregroundStyle(WidgetInk.blockDetail)
                                .lineLimit(1)
                        }
                    }
                } else {
                    spokenTitle
                }
            } else {
                spokenTitle
            }
            Spacer(minLength: 0)
        }
        .padding(.leading, 6)
        .padding(.trailing, 3)
        .padding(.top, isOneLine ? 0 : Self.topPadding)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: isOneLine ? .leading : .topLeading)
        .background {
            shape.fill(tint.opacity(colorScheme == .dark ? CalendarBlockColor.tintOpacity : 0.2))
        }
        .overlay(alignment: .leading) {
            Rectangle().fill(tint).frame(width: 2)
        }
        .clipShape(shape)
        .opacity(status.isClosed ? 0.5 : 1)
    }

    /// Stands in for a title there's no room to draw.
    private var spokenTitle: some View {
        Color.clear
            .accessibilityElement()
            .accessibilityLabel(displayTitle(page))
    }

    static func timeLabel(start: String, end: String?) -> String? {
        ClockTime.range(start: start, end: end)
    }
}

/// A page's folder colour, or grey for a page in no coloured folder.
func blockTint(_ page: PageSummary, in entry: NowEntry) -> Color {
    page.folderId.flatMap { entry.folderColors[$0] }.flatMap { Color(hex: $0) } ?? Color(PikosToken.folderNone)
}
