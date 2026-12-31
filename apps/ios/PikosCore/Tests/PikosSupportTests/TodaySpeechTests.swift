import PikosSupport
import XCTest

final class TodaySpeechTests: XCTestCase {
    private func item(_ title: String, _ time: String? = nil, isOverdue: Bool = false) -> TodaySpeech.Item {
        TodaySpeech.Item(title: title, time: time, isOverdue: isOverdue)
    }

    func testAnEmptyDaySaysSo() {
        XCTAssertEqual(TodaySpeech.sentence(for: []), "Nothing open in Today.")
    }

    func testOnePageIsReadWithItsTime() {
        XCTAssertEqual(TodaySpeech.sentence(for: [item("Standup", "9:30am")]), "One page today: Standup at 9:30am.")
    }

    func testSeveralPagesAreListedInOrder() {
        XCTAssertEqual(
            TodaySpeech.sentence(for: [item("Standup", "9:30am"), item("Pay rent"), item("Gym", "6:00pm")]),
            "3 pages today: Standup at 9:30am, Pay rent, and Gym at 6:00pm.")
    }

    func testPastTheLimitTheRestAreCounted() {
        let pages = (1...7).map { item("Page \($0)") }
        XCTAssertEqual(
            TodaySpeech.sentence(for: pages, limit: 3),
            "7 pages today: Page 1, Page 2, Page 3, and 4 more.")
    }

    func testOverduePagesAreSaidAfterTodaysAndWithoutATimeThatWouldSoundLikeToday() {
        XCTAssertEqual(
            TodaySpeech.sentence(for: [
                item("Call Sam", "9:30am", isOverdue: true), item("Pay rent", isOverdue: true), item("Gym", "6:00pm"),
            ]),
            "One page today: Gym at 6:00pm. 2 overdue: Call Sam and Pay rent.")
        XCTAssertEqual(TodaySpeech.sentence(for: [item("Pay rent", isOverdue: true)]), "One overdue: Pay rent.")
    }

    func testAFullDayLeavesOverduePagesCountedOnly() {
        let pages = (1...5).map { item("Page \($0)") } + [item("Pay rent", isOverdue: true)]
        XCTAssertEqual(
            TodaySpeech.sentence(for: pages),
            "5 pages today: Page 1, Page 2, Page 3, Page 4, and Page 5. One overdue.")
    }
}
