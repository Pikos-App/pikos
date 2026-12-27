import PikosCore
import XCTest

@testable import PikosSupport

/// The cases of the desktop's "a list row's date tone", so both apps colour a page the same way.
final class RowDateToneTests: XCTestCase {
    private let now = "2026-06-15T12:00"
    private let today = "2026-06-15"

    private func page(_ id: String, _ start: String?, isClosed: Bool = false) -> PageSummary {
        PageSummary(
            id: id, folderId: nil, title: id, subtitle: nil, status: isClosed ? "skipped" : "todo", priority: 0, tags: [],
            sortOrder: 0, scheduledStart: start, scheduledEnd: nil, completedAt: nil, parentId: nil, createdAt: "",
            updatedAt: "", isRecurring: false, scheduleLocked: false)
    }

    private func tones(_ pages: [PageSummary]) -> [String: RowDateTone] {
        let nextId = RowDateTone.nextDueTodayId(in: pages, now: now)
        return Dictionary(
            uniqueKeysWithValues: pages.compactMap { page in
                page.scheduledStart.map {
                    let tone = RowDateTone.row(
                        start: $0, isClosed: page.pageStatus.isClosed, isNextDue: page.id == nextId, today: today)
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
            RowDateTone.chip(start: start, end: end, isClosed: isClosed, today: today)
        }
        XCTAssertEqual(chip("2026-06-14"), .overdue)
        XCTAssertEqual(chip("2026-06-14T09:00:00", "2026-06-14T10:00:00"), .overdue)
        XCTAssertEqual(chip("2026-06-14", isClosed: true), .quiet)
        XCTAssertEqual(chip("2026-06-14", "2026-06-16"), .quiet)
        XCTAssertEqual(chip("2026-06-15T07:00:00"), .quiet)
    }
}
