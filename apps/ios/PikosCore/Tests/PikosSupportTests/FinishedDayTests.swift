import XCTest

@testable import PikosSupport

/// The same cases as `packages/core/src/format/finishedDay.test.ts`.
final class FinishedDayTests: XCTestCase {
    private let twelveHour = Locale(identifier: "en_US")

    func testCountsTheDaysPagesOneInTheSingular() {
        XCTAssertEqual(FinishedDay.finished(1), "You finished 1 page.")
        XCTAssertEqual(FinishedDay.finished(6), "You finished 6 pages.")
    }

    func testNamesTomorrowsFirstPageWithItsTimeAndHowManyFollow() {
        func line(total: Int) -> String {
            FinishedDay.tomorrow(
                title: "Daily standup", start: "2026-09-16T09:30:00", total: total, locale: twelveHour)
        }

        XCTAssertEqual(line(total: 4), "Tomorrow starts with Daily standup at 9:30am, and 3 more.")
        XCTAssertEqual(line(total: 1), "Tomorrow starts with Daily standup at 9:30am.")
    }

    func testGivesAnAllDayFirstPageNoTimeAndAnUntitledOneAName() {
        let line = FinishedDay.tomorrow(title: "", start: "2026-09-16", total: 2, locale: twelveHour)
        XCTAssertEqual(line, "Tomorrow starts with Untitled, and 1 more.")
    }

    func testWritesTheTimeInTheDevicesClock() {
        let line = FinishedDay.tomorrow(
            title: "Review", start: "2026-09-16T14:05:00", total: 1, locale: Locale(identifier: "en_GB"))
        XCTAssertEqual(line, "Tomorrow starts with Review at 14:05.")
    }
}
