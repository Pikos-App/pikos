import PikosCore
import XCTest

@testable import PikosSupport

/// The cases of the desktop's "a list row's date tone", so both apps colour a page the same way.
final class RowDateToneTests: XCTestCase {
    private let now = "2026-06-15T12:00"

    private func page(_ id: String, _ start: String?, end: String? = nil, isClosed: Bool = false) -> PageSummary {
        PageSummary(
            id: id, folderId: nil, title: id, subtitle: nil, status: isClosed ? "skipped" : "todo", priority: 0, tags: [],
            sortOrder: 0, scheduledStart: start, scheduledEnd: end, completedAt: nil, parentId: nil, createdAt: "",
            updatedAt: "", isRecurring: false, scheduleLocked: false)
    }

    private func tones(_ pages: [PageSummary], now: String? = nil) -> [String: RowDateTone] {
        let now = now ?? self.now
        let nextId = RowDateTone.nextDueTodayId(in: pages, now: now)
        return Dictionary(
            uniqueKeysWithValues: pages.compactMap { page in
                page.scheduledStart.map {
                    let tone = RowDateTone.row(
                        start: $0, end: page.scheduledEnd, isClosed: page.pageStatus.isClosed,
                        isNextDue: page.id == nextId, now: now)
                    return (page.id, tone)
                }
            })
    }

    // qa: IOS-144:2
    func testAnEarlierDayIsRedOnlyTheNextPageTodayIsAmberAndTheRestAreGrey() {
        XCTAssertEqual(
            tones([
                page("no date", nil),
                page("earlier day", "2026-06-14T16:00:00"),
                page("past today", "2026-06-15T09:00:00"),
                page("later today", "2026-06-15T17:00:00"),
                page("next today", "2026-06-15T13:00:00"),
                page("all-day today", "2026-06-15"),
                page("tomorrow", "2026-06-16"),
            ]),
            [
                "earlier day": .overdue, "past today": .quiet, "later today": .quiet, "next today": .next,
                "all-day today": .quiet, "tomorrow": .quiet,
            ])
    }

    // qa: IOS-144:2
    func testAnAllDayPageTodayIsAmberOnceNoTimedPageIsAhead() {
        XCTAssertEqual(
            tones([
                page("past today", "2026-06-15T09:00:00"),
                page("done later", "2026-06-15T17:00:00", isClosed: true),
                page("all-day today", "2026-06-15"),
                page("second all-day", "2026-06-15"),
            ]),
            [
                "past today": .quiet, "done later": .quiet, "all-day today": .next, "second all-day": .quiet,
            ])
    }

    func testACompletedPagesDateIsGreyEvenFromAnEarlierDay() {
        XCTAssertEqual(tones([page("done earlier", "2026-06-10", isClosed: true)]), ["done earlier": .quiet])
    }

    func testAnOpenPagesOwnDateIsRedOnlyOnceItsLastDayIsPast() {
        func chip(_ start: String, _ end: String? = nil, isClosed: Bool = false) -> RowDateTone {
            RowDateTone.chip(start: start, end: end, isClosed: isClosed, now: now)
        }
        XCTAssertEqual(chip("2026-06-14"), .overdue)
        XCTAssertEqual(chip("2026-06-14T09:00:00", "2026-06-14T10:00:00"), .overdue)
        XCTAssertEqual(chip("2026-06-14", isClosed: true), .quiet)
        XCTAssertEqual(chip("2026-06-14", "2026-06-16"), .quiet)
        XCTAssertEqual(chip("2026-06-15T07:00:00"), .quiet)
        XCTAssertEqual(chip("2026-06-15T11:00:00", "2026-06-15T13:00:00"), .now)
        XCTAssertEqual(chip("2026-06-15T11:00:00", "2026-06-15T13:00:00", isClosed: true), .quiet)
    }

    // qa: IOS-252:5
    func testAPageOnNowIsTealAndTheNextOneKeepsTheAmber() {
        XCTAssertEqual(
            tones([
                page("on now", "2026-06-15T11:00:00", end: "2026-06-15T13:00:00"),
                page("since yesterday", "2026-06-14T22:00:00", end: "2026-06-15T12:30:00"),
                page("done", "2026-06-15T11:00:00", end: "2026-06-15T13:00:00", isClosed: true),
                page("no end", "2026-06-15T11:00:00"),
                page("all-day span", "2026-06-15", end: "2026-06-16"),
                page("later", "2026-06-15T15:00:00", end: "2026-06-15T16:00:00"),
            ]),
            [
                "on now": .now, "since yesterday": .now, "done": .quiet, "no end": .quiet, "all-day span": .quiet,
                "later": .next,
            ])
    }

    // qa: IOS-252:5
    func testNowRunsFromTheStartUpToTheEndWithOrWithoutSecondsOnTheClock() {
        let pages = [page("page", "2026-06-15T12:00:00", end: "2026-06-15T13:00:00")]

        XCTAssertEqual(tones(pages, now: "2026-06-15T11:59:59"), ["page": .next])
        for clock in ["2026-06-15T12:00", "2026-06-15T12:00:00", "2026-06-15T12:59", "2026-06-15T12:59:59"] {
            XCTAssertEqual(tones(pages, now: clock), ["page": .now], clock)
        }
        for clock in ["2026-06-15T13:00", "2026-06-15T13:00:00"] {
            XCTAssertEqual(tones(pages, now: clock), ["page": .quiet], clock)
        }
    }
}
