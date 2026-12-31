import PikosCore
import PikosSupport
import XCTest

final class BlockSpeechTests: XCTestCase {
    private func entry(_ title: String, at start: String, status: PageStatus = .open, isRecurring: Bool = false) -> CalendarEntry {
        CalendarEntry(
            pageId: "page", key: "page", title: title, status: status.rawValue, priority: 0,
            folderId: nil, tags: [], createdAt: "2026-12-01T09:00:00.000Z", scheduledStart: start, scheduledEnd: nil,
            isVirtual: false, originalDate: nil, isRecurring: isRecurring, isSyncedOrigin: false, ruleId: nil,
            scheduleLocked: false, subtitle: nil, pageScheduledStart: start, pageScheduledEnd: nil)
    }

    // qa: IOS-165:2
    func testAnAllDayPageSaysItIsAllDayWhetherItIsDoneAndItsWeekdayOnlyWhenGivenOne() {
        let open = entry("Pay rent", at: "2026-12-14")
        let done = entry("Pay rent", at: "2026-12-14", status: .done)
        let skipped = entry("Pay rent", at: "2026-12-14", status: .skipped)

        XCTAssertEqual(BlockSpeech.label(for: open, day: nil, time: nil), "Pay rent, all day")
        XCTAssertEqual(BlockSpeech.label(for: done, day: nil, time: nil), "Pay rent, all day, done")
        XCTAssertEqual(BlockSpeech.label(for: skipped, day: nil, time: nil), "Pay rent, all day, skipped")
        XCTAssertEqual(BlockSpeech.label(for: done, day: "Monday", time: nil), "Pay rent, Monday, all day, done")
    }

    func testATimedPageSaysItsTimeThenThatItRunsOnAndRepeats() {
        XCTAssertEqual(
            BlockSpeech.label(
                for: entry("", at: "2026-12-14T23:00:00", isRecurring: true), day: "Monday", time: "11:00pm",
                continuesAfter: true),
            "Untitled, Monday, 11:00pm, continues into the next day, repeating")
    }
}
