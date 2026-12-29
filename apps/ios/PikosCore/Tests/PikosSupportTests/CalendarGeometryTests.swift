import PikosCore
import XCTest

@testable import PikosSupport

/// The arithmetic between a stored wall clock and a position on screen. The failure mode is
/// quiet: a block an hour out, or a multi-day event as a sliver at midnight, both look like
/// plausible calendars.
final class CalendarGeometryTests: XCTestCase {
    private let metrics = CalendarGeometry.Metrics()

    func testReadsTheDateAndTimeHalves() {
        XCTAssertEqual(CalendarGeometry.day(of: "2026-03-23T09:30:00"), "2026-03-23")
        XCTAssertEqual(CalendarGeometry.day(of: "2026-03-23"), "2026-03-23")
        XCTAssertEqual(CalendarGeometry.minutesIntoDay("2026-03-23T09:30:00"), 570)
        XCTAssertEqual(CalendarGeometry.minutesIntoDay("2026-03-23T00:00:00"), 0)
        XCTAssertEqual(CalendarGeometry.minutesIntoDay("2026-03-23T23:59:00"), 1439)
    }

    /// Returning 0 instead of nil would place every all-day event at midnight in the timed grid.
    func testAnAllDayValueHasNoTime() {
        XCTAssertTrue(CalendarGeometry.isAllDay("2026-03-23"))
        XCTAssertFalse(CalendarGeometry.isAllDay("2026-03-23T09:00:00"))
        XCTAssertNil(CalendarGeometry.minutesIntoDay("2026-03-23"))
    }

    /// A short or mangled string must not crash a calendar: `Array(iso)[11...12]` would trap.
    func testMalformedValuesAreRefusedRatherThanTrapped() {
        for bad in ["", "2026", "2026-03-23T", "2026-03-23X09:30:00", "2026-03-23T09-30:00"] {
            XCTAssertNil(CalendarGeometry.minutesIntoDay(bad), "should refuse \(bad)")
        }
        XCTAssertNil(CalendarGeometry.day(of: "2026-03"))
        XCTAssertNil(CalendarGeometry.minutesIntoDay("2026-03-23T25:00:00"))
        XCTAssertNil(CalendarGeometry.minutesIntoDay("2026-03-23T09:75:00"))
    }

    private func place(
        start: String, end: String?, on day: String, metrics: CalendarGeometry.Metrics
    ) -> CGRect? {
        CalendarGeometry.layOut(
            [LayoutPage(id: "page", createdAt: "", scheduledStart: start, scheduledEnd: end)],
            on: day, columnWidth: 300, metrics: metrics
        ).first?.frame
    }

    func testPlacesAnEventAtItsHour() {
        let placed = place(
            start: "2026-03-23T09:00:00", end: "2026-03-23T10:00:00",
            on: "2026-03-23", metrics: metrics)
        XCTAssertEqual(placed?.minY, 9 * metrics.hourHeight)
        XCTAssertEqual(placed?.height, metrics.hourHeight)
    }

    func testAnEventWithNoEndGetsTheMinimumHeight() {
        let placed = place(
            start: "2026-03-23T09:00:00", end: nil, on: "2026-03-23", metrics: metrics)
        XCTAssertEqual(placed?.height, metrics.minBlockHeight)
        XCTAssertEqual(placed?.minY, 9 * metrics.hourHeight)
    }

    func testAVeryShortEventIsStillTappable() {
        let placed = place(
            start: "2026-03-23T09:00:00", end: "2026-03-23T09:05:00",
            on: "2026-03-23", metrics: metrics)
        XCTAssertEqual(placed?.height, metrics.minBlockHeight)
    }

    func testAnEventContinuingFromYesterdayStartsAtTheTop() {
        let placed = place(
            start: "2026-03-22T22:00:00", end: "2026-03-23T02:00:00",
            on: "2026-03-23", metrics: metrics)
        XCTAssertEqual(placed?.minY, 0)
        XCTAssertEqual(placed?.height, 2 * metrics.hourHeight)
    }

    func testAnEventRunningIntoTomorrowStopsAtMidnight() {
        let placed = place(
            start: "2026-03-22T22:00:00", end: "2026-03-23T02:00:00",
            on: "2026-03-22", metrics: metrics)
        XCTAssertEqual(placed?.minY, 22 * metrics.hourHeight)
        XCTAssertEqual(placed?.height, 2 * metrics.hourHeight)
        XCTAssertEqual(
            (placed?.minY ?? 0) + (placed?.height ?? 0), metrics.dayHeight,
            "the block must end exactly at the foot of the grid")
    }

    func testABlockNeverOverflowsTheFootOfTheGrid() {
        let placed = place(
            start: "2026-03-23T23:58:00", end: nil, on: "2026-03-23", metrics: metrics)
        let bottom = (placed?.minY ?? 0) + (placed?.height ?? 0)
        XCTAssertLessThanOrEqual(bottom, metrics.dayHeight)
        XCTAssertEqual(placed?.height, metrics.minBlockHeight, "and keeps its minimum height")
    }

    func testAnEventOnAnotherDayIsNotPlaced() {
        XCTAssertNil(
            place(
                start: "2026-03-25T09:00:00", end: nil, on: "2026-03-23", metrics: metrics))
        XCTAssertNil(
            place(
                start: "2026-03-21T09:00:00", end: "2026-03-21T10:00:00",
                on: "2026-03-23", metrics: metrics))
    }

    private func layOut(
        _ times: [(String, String?)], metrics: CalendarGeometry.Metrics
    ) -> [CalendarGeometry.PlacedBlock] {
        let day = "2026-03-23"
        let pages = times.enumerated().map { index, time in
            LayoutPage(
                id: "\(index)", createdAt: "", scheduledStart: "\(day)T\(time.0):00",
                scheduledEnd: time.1.map { "\(day)T\($0):00" })
        }

        return CalendarGeometry.layOut(pages, on: day, columnWidth: 300, metrics: metrics)
            .sorted { $0.id < $1.id }
    }

    /// Each density at the hour heights small, default and large text make of it.
    private var everyHourHeight: [CGFloat] {
        Preferences.CalendarDensity.allCases.flatMap { density in
            [0.82, 1, 1.35].map { CGFloat(density.hourHeight * $0) }
        }
    }

    func testBackToBackPagesAreFullWidthAndNeitherCoversTheOther() {
        for hourHeight in everyHourHeight {
            let metrics = CalendarGeometry.Metrics(hourHeight: hourHeight)
            let placed = layOut([("09:00", "09:15"), ("09:15", "10:00")], metrics: metrics)

            XCTAssertEqual(placed.map(\.frame.width), [300, 300], "at \(hourHeight)pt an hour")
            XCTAssertLessThanOrEqual(placed[0].frame.maxY, placed[1].frame.minY)
            XCTAssertEqual(placed[1].frame.minY, 9.25 * hourHeight, accuracy: 0.001)
        }
    }

    func testAShortPageStillTakesATouchAsTallAsTheMinimumWhereTheGridAboveIsEmpty() {
        let placed = layOut([("09:00", "09:15"), ("09:15", "09:30")], metrics: .init(hourHeight: 48))

        XCTAssertEqual(placed[0].frame.height, 12)
        XCTAssertEqual(placed[0].touchReach, 10)
        XCTAssertEqual(placed[1].frame.height, 22, "nothing starts under it")
        XCTAssertEqual(placed[1].touchReach, 0)
    }

    func testAShortPagesTouchNeverReachesIntoTheOneAboveIt() {
        let placed = layOut(
            [("08:00", "09:00"), ("09:00", "09:15"), ("09:15", "10:00")], metrics: .init(hourHeight: 48))
        XCTAssertEqual(placed[1].touchReach, 0)
    }

    func testBackToBackPagesAtTheEndOfTheDayDoNotCoverEachOther() {
        for hourHeight in everyHourHeight {
            let metrics = CalendarGeometry.Metrics(hourHeight: hourHeight)
            let placed = layOut([("23:30", "23:45"), ("23:45", nil)], metrics: metrics)

            XCTAssertEqual(placed.map(\.frame.width), [300, 300])
            XCTAssertLessThanOrEqual(placed[0].frame.maxY, placed[1].frame.minY)
            XCTAssertLessThanOrEqual(placed[1].frame.maxY, metrics.dayHeight)
        }
    }

    func testAPageWithNoEndSharesOnlyWithOnesStartingInItsQuarterHour() {
        XCTAssertEqual(layOut([("09:00", nil), ("09:10", "10:00")], metrics: metrics).map(\.frame.width), [150, 150])
        XCTAssertEqual(layOut([("09:00", nil), ("09:15", "10:00")], metrics: metrics).map(\.frame.width), [300, 300])
    }

    func testThreePagesWithinHalfAnHourSitInThreeLanesWithNoneOverAnother() {
        let placed = layOut([("09:00", "10:00"), ("09:15", "10:00"), ("09:30", "10:00")], metrics: metrics)
        XCTAssertEqual(placed.map(\.frame.minX), [0, 100, 200])
        XCTAssertEqual(placed.map(\.frame.width), [100, 100, 100])
    }

    func testABlockStartingWellBelowItsHostTakesALaneBesideItRatherThanCascading() {
        let placed = layOut([("08:00", "10:00"), ("09:00", "10:00")], metrics: metrics)
        XCTAssertEqual(placed.map(\.frame.minX), [0, 150])
        XCTAssertEqual(placed.map(\.frame.width), [150, 150])
    }

    func testAClusterSplitsOnlyItsOwnBlocks() {
        let placed = layOut([("08:00", "09:00"), ("08:30", "09:30"), ("11:00", "12:00")], metrics: metrics)
        XCTAssertEqual(placed.map(\.frame.minX), [0, 150, 0])
        XCTAssertEqual(placed.map(\.frame.width), [150, 150, 300])
    }

    func testAPageEndingOffTheQuarterHourLeavesTheNextOneFullWidth() {
        let placed = layOut([("09:00", "09:20"), ("09:20", "10:00")], metrics: metrics)
        XCTAssertEqual(placed.map(\.frame.minX), [0, 0])
        XCTAssertEqual(placed.map(\.frame.width), [300, 300])
    }

    private func layOutFolding(
        _ times: [(String, String)], columnWidth: CGFloat, window: ClosedRange<CGFloat> = 0...(24 * 64)
    ) -> (blocks: [CalendarGeometry.PlacedBlock], folded: [CalendarGeometry.FoldedPages]) {
        let day = "2026-03-23"
        let pages = times.enumerated().map { index, time in
            LayoutPage(
                id: "\(index)", createdAt: "", scheduledStart: "\(day)T\(time.0):00",
                scheduledEnd: "\(day)T\(time.1):00")
        }

        return CalendarGeometry.layOutFolding(
            pages, on: day, columnWidth: columnWidth, metrics: .init(hourHeight: 64),
            widths: .init(lane: 60, count: 24), window: window)
    }

    func testLanesThatFitAreNotFolded() {
        let layout = layOutFolding([("09:00", "10:00"), ("09:15", "10:00")], columnWidth: 120)
        XCTAssertEqual(layout.blocks.map(\.frame.width), [60, 60])
        XCTAssertEqual(layout.folded, [])
    }

    func testLanesTooNarrowFoldIntoACountBesideTheOnesThatFit() {
        let times = [("09:00", "10:00"), ("09:15", "10:00"), ("09:30", "10:00")]

        let narrow = layOutFolding(times, columnWidth: 126)
        XCTAssertEqual(narrow.blocks.map(\.id), ["0"])
        XCTAssertEqual(narrow.blocks.map(\.frame.width), [102])
        XCTAssertEqual(narrow.folded.map(\.ids), [["1", "2"]])
        XCTAssertEqual(narrow.folded.map(\.frame), [CGRect(x: 102, y: 9.25 * 64, width: 24, height: 48)])

        let wider = layOutFolding(times, columnWidth: 150)
        XCTAssertEqual(wider.blocks.map(\.frame.width), [63, 63])
        XCTAssertEqual(wider.folded.map(\.ids), [["2"]])
    }

    func testTheFirstLaneNeverFoldsHoweverNarrow() {
        let layout = layOutFolding([("09:00", "10:00"), ("09:15", "10:00")], columnWidth: 50)
        XCTAssertEqual(layout.blocks.map(\.frame.width), [26])
        XCTAssertEqual(layout.folded.map(\.ids), [["1"]])
    }

    func testFoldedPagesApartInTimeGetACountEach() {
        let layout = layOutFolding(
            [("09:00", "12:00"), ("09:15", "10:00"), ("11:00", "12:00")], columnWidth: 100)
        XCTAssertEqual(layout.folded.map(\.ids), [["1"], ["2"]])
    }

    func testACountLeavesOutPagesOutsideTheHoursShown() {
        let layout = layOutFolding(
            [("09:00", "12:00"), ("09:15", "10:00"), ("09:30", "11:00")], columnWidth: 100,
            window: (10 * 64)...(12 * 64))
        XCTAssertEqual(layout.folded.map(\.ids), [["2"]])
        XCTAssertEqual(layout.folded.map { $0.frame.minY }, [640.0], "it starts where the hours do")
    }

    func testTheNowIndicatorOnlyAppearsOnToday() {
        XCTAssertEqual(
            CalendarGeometry.nowOffset(
                now: "2026-03-23T06:00:00", on: "2026-03-23", metrics: metrics),
            6 * metrics.hourHeight)
        XCTAssertNil(
            CalendarGeometry.nowOffset(
                now: "2026-03-23T06:00:00", on: "2026-03-24", metrics: metrics))
    }

    func testATouchSnapsDownToTheHalfHour() {
        let metrics = CalendarGeometry.Metrics(hourHeight: 60)
        XCTAssertEqual(CalendarGeometry.slotMinute(atY: 15 * 60 + 4, metrics: metrics), 15 * 60)
        XCTAssertEqual(CalendarGeometry.slotMinute(atY: 15 * 60 + 29, metrics: metrics), 15 * 60)
        XCTAssertEqual(CalendarGeometry.slotMinute(atY: 15 * 60 + 31, metrics: metrics), 15 * 60 + 30)
    }

    func testSlotsFollowTheHourHeight() {
        // At 88 points an hour, 3pm is 1320 points down.
        let metrics = CalendarGeometry.Metrics(hourHeight: 88)
        XCTAssertEqual(CalendarGeometry.slotMinute(atY: 1320, metrics: metrics), 15 * 60)
        XCTAssertEqual(CalendarGeometry.slotMinute(atY: 1320 + 44, metrics: metrics), 15 * 60 + 30)
    }

    func testSlotsAreClampedIntoTheDay() {
        let metrics = CalendarGeometry.Metrics(hourHeight: 64)
        XCTAssertEqual(CalendarGeometry.slotMinute(atY: -20, metrics: metrics), 0)
        XCTAssertEqual(CalendarGeometry.slotMinute(atY: metrics.dayHeight, metrics: metrics), 23 * 60 + 30)
        XCTAssertEqual(
            CalendarGeometry.slotMinute(atY: metrics.dayHeight * 2, metrics: metrics), 23 * 60 + 30)
    }

    func testAQuarterHourSlotIsAvailable() {
        let metrics = CalendarGeometry.Metrics(hourHeight: 60)
        XCTAssertEqual(
            CalendarGeometry.slotMinute(atY: 9 * 60 + 50, metrics: metrics, slotMinutes: 15), 9 * 60 + 45)
    }

    func testASlotRoundTripsThroughTheStorageFormat() {
        let clock = CalendarGeometry.wallClock(day: "2026-09-14", minute: 15 * 60 + 30)
        XCTAssertEqual(clock, "2026-09-14T15:30:00")
        XCTAssertEqual(CalendarGeometry.minutesIntoDay(clock), 15 * 60 + 30)
        XCTAssertEqual(CalendarGeometry.day(of: clock), "2026-09-14")
        XCTAssertEqual(CalendarGeometry.wallClock(day: "2026-09-14", minute: 0), "2026-09-14T00:00:00")
    }

    func testADroppedTimedPageKeepsItsLength() {
        let dropped = CalendarGeometry.dropSchedule(
            day: "2026-09-14", minute: 16 * 60,
            previousStart: "2026-09-10T10:00:00", previousEnd: "2026-09-10T11:45:00")
        XCTAssertEqual(dropped.start, "2026-09-14T16:00:00")
        XCTAssertEqual(dropped.end, "2026-09-14T17:45:00")
    }

    func testADroppedUndatedOrAllDayPageGetsAStartAndNoEnd() {
        let undated = CalendarGeometry.dropSchedule(
            day: "2026-09-14", minute: 9 * 60 + 15, previousStart: nil, previousEnd: nil)
        XCTAssertEqual(undated.start, "2026-09-14T09:15:00")
        XCTAssertNil(undated.end)

        let allDay = CalendarGeometry.dropSchedule(
            day: "2026-09-14", minute: 9 * 60, previousStart: "2026-09-10", previousEnd: "2026-09-12")
        XCTAssertNil(allDay.end)
    }

    func testALateDropEndsAtMidnightRatherThanTomorrow() {
        let dropped = CalendarGeometry.dropSchedule(
            day: "2026-09-14", minute: 23 * 60 + 30,
            previousStart: "2026-09-10T10:00:00", previousEnd: "2026-09-10T12:00:00")
        XCTAssertEqual(dropped.end, "2026-09-14T23:59:00")
    }

    func testADropSnapsDownToTheQuarterHourUnderTheFinger() {
        XCTAssertEqual(CalendarGeometry.dropMinute(atY: 0, firstHour: 15, hourHeight: 40), 15 * 60)
        XCTAssertEqual(CalendarGeometry.dropMinute(atY: 39, firstHour: 15, hourHeight: 40), 15 * 60 + 45)
        XCTAssertEqual(CalendarGeometry.dropMinute(atY: 50, firstHour: 15, hourHeight: 40), 16 * 60 + 15)
        XCTAssertEqual(CalendarGeometry.dropMinute(atY: -30, firstHour: 0, hourHeight: 40), 0)
        XCTAssertEqual(CalendarGeometry.dropMinute(atY: 400, firstHour: 22, hourHeight: 40), 23 * 60 + 45)
    }

    private func resize(_ start: String, _ end: String?, _ edge: CalendarGeometry.BlockEdge, _ minute: Int)
        -> [String]?
    {
        CalendarGeometry.resized(start: start, end: end, edge: edge, toMinute: minute).map { [$0.start, $0.end] }
    }

    func testTheBottomEdgeMovesTheEndToTheNearestQuarterHour() {
        XCTAssertEqual(
            resize("2026-09-14T09:00:00", "2026-09-14T10:00:00", .bottom, 11 * 60 + 8),
            ["2026-09-14T09:00:00", "2026-09-14T11:15:00"])
    }

    func testTheTopEdgeMovesTheStartAndKeepsTheEnd() {
        XCTAssertEqual(
            resize("2026-09-14T09:00:00", "2026-09-14T10:00:00", .top, 8 * 60 + 20),
            ["2026-09-14T08:15:00", "2026-09-14T10:00:00"])
    }

    func testNeitherEdgeCanMakeAPageShorterThanAQuarterHour() {
        XCTAssertEqual(
            resize("2026-09-14T09:00:00", "2026-09-14T10:00:00", .bottom, 8 * 60),
            ["2026-09-14T09:00:00", "2026-09-14T09:15:00"])
        XCTAssertEqual(
            resize("2026-09-14T09:00:00", "2026-09-14T10:00:00", .top, 11 * 60),
            ["2026-09-14T09:45:00", "2026-09-14T10:00:00"])
    }

    func testAPageWithNoEndGainsOneFromEitherEdge() {
        XCTAssertEqual(
            resize("2026-09-14T09:00:00", nil, .bottom, 10 * 60),
            ["2026-09-14T09:00:00", "2026-09-14T10:00:00"])
        XCTAssertEqual(
            resize("2026-09-14T09:00:00", nil, .top, 8 * 60),
            ["2026-09-14T08:00:00", "2026-09-14T09:00:00"])
    }

    func testAnEdgeStaysInsideItsDay() {
        XCTAssertEqual(
            resize("2026-09-14T22:00:00", "2026-09-14T23:00:00", .bottom, 25 * 60),
            ["2026-09-14T22:00:00", "2026-09-14T23:59:00"])
        XCTAssertEqual(
            resize("2026-09-14T01:00:00", "2026-09-14T02:00:00", .top, -90),
            ["2026-09-14T00:00:00", "2026-09-14T02:00:00"])
    }

    func testAnAllDayOrOvernightPageIsNotResizedByAnEdge() {
        XCTAssertNil(resize("2026-09-14", "2026-09-15", .bottom, 600))
        XCTAssertNil(resize("2026-09-14T22:00:00", "2026-09-15T01:00:00", .bottom, 23 * 60))
    }

    private func stretch(_ start: Int, toMinute minute: Double) -> [Int] {
        let metrics = CalendarGeometry.Metrics(hourHeight: 60)
        let range = CalendarGeometry.stretched(from: start, toY: CGFloat(minute), metrics: metrics)
        return [range.start, range.end]
    }

    func testAPressThatHasNotMovedIsAQuarterHour() {
        XCTAssertEqual(stretch(15 * 60, toMinute: 15 * 60 + 4), [15 * 60, 15 * 60 + 15])
    }

    func testDraggingDownMovesTheEndToTheNearestQuarterHour() {
        XCTAssertEqual(stretch(15 * 60, toMinute: 16 * 60 + 37), [15 * 60, 16 * 60 + 30])
        XCTAssertEqual(stretch(15 * 60, toMinute: 16 * 60 + 38), [15 * 60, 16 * 60 + 45])
    }

    func testDraggingUpMovesTheStartAndKeepsThePressedQuarter() {
        XCTAssertEqual(stretch(15 * 60, toMinute: 14 * 60), [14 * 60, 15 * 60 + 15])
    }

    func testAStretchStaysInsideTheDay() {
        XCTAssertEqual(stretch(23 * 60, toMinute: 25 * 60), [23 * 60, 24 * 60])
        XCTAssertEqual(stretch(30, toMinute: -60), [0, 45])
    }

    private let folded = CalendarGeometry.Metrics(
        hourHeight: 60,
        collapse: CalendarGeometry.Collapse(topHour: 6, bottomHour: 22, topCollapsed: true, bottomCollapsed: true))

    func testFoldedBandsPressTheirHoursIntoTheBandHeight() {
        XCTAssertEqual(folded.topBandHeight, 40)
        XCTAssertEqual(folded.y(atMinute: 6 * 60), 40)
        XCTAssertEqual(folded.y(atMinute: 7 * 60), 100)
        XCTAssertEqual(folded.y(atMinute: 22 * 60), 40 + 16 * 60)
        XCTAssertEqual(folded.dayHeight, 40 + 16 * 60 + 40)
    }

    func testAPointMapsBackToTheMinuteItCameFrom() {
        for minute in [0.0, 180, 360, 615, 1320, 1400, 1440] {
            XCTAssertEqual(folded.minute(atY: folded.y(atMinute: minute)), minute, accuracy: 0.001)
        }
    }

    func testNothingFoldedIsTheGridAsItWas() {
        let plain = CalendarGeometry.Metrics(hourHeight: 60)
        XCTAssertEqual(plain.y(atMinute: 615), 615)
        XCTAssertEqual(plain.dayHeight, 24 * 60)
    }

    func testABlockInsideAFoldedBandIsCountedByTheBandRatherThanDrawn() {
        XCTAssertEqual(
            CalendarGeometry.foldedBand(
                start: "2026-09-14T05:00:00", end: "2026-09-14T05:30:00", on: "2026-09-14", metrics: folded), .top)
        XCTAssertEqual(
            CalendarGeometry.foldedBand(
                start: "2026-09-14T22:30:00", end: nil, on: "2026-09-14", metrics: folded), .bottom)
        XCTAssertNil(
            CalendarGeometry.foldedBand(
                start: "2026-09-14T05:30:00", end: "2026-09-14T07:00:00", on: "2026-09-14", metrics: folded))
    }

    func testABlockRunningOutOfTheEarlyBandStartsAtItsEdge() {
        let placed = place(
            start: "2026-09-14T05:00:00", end: "2026-09-14T07:00:00", on: "2026-09-14", metrics: folded)
        XCTAssertEqual(placed?.minY, 36)
        XCTAssertEqual(placed?.height, 100 - 36)
    }

    func testAPressOnTheFoldedGridLandsOnTheHourUnderIt() {
        XCTAssertEqual(CalendarGeometry.slotMinute(atY: 100, metrics: folded, slotMinutes: 15), 7 * 60)
        XCTAssertEqual(CalendarGeometry.dropMinute(atY: 100 + 37, metrics: folded), 7 * 60 + 30)
    }

    private let week = (16...22).map { "2026-03-\($0)" }

    private func bars(over days: [String]) -> [AllDayBar] {
        let page = { (id: String, start: String, end: String?) in
            LayoutPage(id: id, createdAt: "2026-03-01T00:00:00", scheduledStart: start, scheduledEnd: end)
        }
        let pages = [
            page("trip", "2026-03-13", "2026-03-18"),
            page("holiday", "2026-03-17", "2026-04-02"),
            page("bins", "2026-03-22", nil),
        ]

        return layoutAllDay(pages: pages, days: days)
    }

    func testEveryAllDayBarStaysInsideTheDaysShownInAWeekThreeDaysAndOne() {
        for count in [7, 3, 1] {
            for first in 0...(week.count - count) {
                let days = Array(week[first..<first + count])
                let laidOut = bars(over: days)

                XCTAssertFalse(laidOut.isEmpty, "\(days)")
                for bar in laidOut {
                    XCTAssertLessThanOrEqual(Int(bar.startCol + bar.span), days.count, "\(bar.pageId) over \(days)")
                    XCTAssertEqual(CalendarGeometry.covered(by: bar, of: days).count, Int(bar.span))
                }
            }
        }
    }

    func testABarLaidOutForAWeekCoversOnlyTheDaysStillShown() throws {
        let laidOut = bars(over: week)
        let bins = try XCTUnwrap(laidOut.first { $0.pageId == "bins" })
        let holiday = try XCTUnwrap(laidOut.first { $0.pageId == "holiday" })

        XCTAssertEqual(CalendarGeometry.covered(by: bins, of: week), ["2026-03-22"])
        XCTAssertEqual(CalendarGeometry.covered(by: bins, of: Array(week.prefix(3))), [])
        XCTAssertEqual(CalendarGeometry.covered(by: holiday, of: Array(week.prefix(3))), ["2026-03-17", "2026-03-18"])
        XCTAssertEqual(CalendarGeometry.covered(by: holiday, of: Array(week.prefix(1))), [])
    }
}
