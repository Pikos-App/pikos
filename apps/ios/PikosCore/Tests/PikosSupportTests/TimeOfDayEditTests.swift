import PikosSupport
import XCTest

final class TimeOfDayEditTests: XCTestCase {
    private let day = "2026-09-15"

    private func typed(_ text: String, start: String? = nil, end: String? = nil) -> [String?]? {
        TimeOfDayEdit.typed(text, start: start ?? day, end: end).map { [$0.start, $0.end] }
    }

    func testAnExactTimeLandsOnThePagesDay() {
        XCTAssertEqual(typed("9:05"), ["2026-09-15T09:05:00", nil])
        XCTAssertEqual(typed("3pm"), ["2026-09-15T15:00:00", nil])
        XCTAssertEqual(typed("at 21:30"), ["2026-09-15T21:30:00", nil])
    }

    func testMidnightIsThePagesOwnDay() {
        XCTAssertEqual(typed("12am"), ["2026-09-15T00:00:00", nil])
        XCTAssertEqual(typed("12am for 45m"), ["2026-09-15T00:00:00", "2026-09-15T00:45:00"])
    }

    func testATypedLengthSetsTheEnd() {
        XCTAssertEqual(typed("3pm for 45m"), ["2026-09-15T15:00:00", "2026-09-15T15:45:00"])
    }

    func testATimeAloneKeepsTheLengthThePageHad() {
        XCTAssertEqual(
            typed("9:05", start: "2026-09-15T15:00:00", end: "2026-09-15T16:30:00"),
            ["2026-09-15T09:05:00", "2026-09-15T10:35:00"])
    }

    func testTextWithNoTimeOrAnotherDayChangesNothing() {
        XCTAssertNil(typed("lunch"))
        XCTAssertNil(typed("friday"))
        XCTAssertNil(typed("tomorrow 3pm"))
        XCTAssertNil(typed("every day at 9am"))
    }

    private func placed(_ minute: Int, _ start: String, _ end: String?) -> [String?] {
        let placed = TimeOfDayEdit.placed(at: minute, start: start, end: end)
        return [placed.start, placed.end]
    }

    func testAPageEndingOnALaterDayKeepsItsLength() {
        XCTAssertEqual(
            placed(21 * 60, "2026-09-15T22:00:00", "2026-09-16T01:00:00"),
            ["2026-09-15T21:00:00", "2026-09-16T00:00:00"])
        XCTAssertEqual(
            placed(19 * 60, "2026-09-15T22:00:00", "2026-09-16T01:00:00"),
            ["2026-09-15T19:00:00", "2026-09-15T22:00:00"])
        XCTAssertEqual(
            placed(23 * 60, "2026-09-15T09:00:00", "2026-09-30T12:00:00"),
            ["2026-09-15T23:00:00", "2026-10-01T02:00:00"])
    }

    func testAnAllDayRangeGivenATimeStillEndsOnItsLastDay() {
        XCTAssertEqual(placed(9 * 60, day, "2026-09-17"), ["2026-09-15T09:00:00", "2026-09-17T09:00:00"])
    }

    func testACarriedBlockSnapsToTheQuarterHour() {
        XCTAssertEqual(TimeOfDayEdit.carried(from: 9 * 60, by: 64, hourHeight: 64), 10 * 60)
        XCTAssertEqual(TimeOfDayEdit.carried(from: 9 * 60 + 5, by: 16, hourHeight: 64), 9 * 60 + 15)
        XCTAssertEqual(TimeOfDayEdit.carried(from: 9 * 60, by: -40, hourHeight: 64), 8 * 60 + 30)
    }

    func testABlockBarelyNudgedKeepsItsExactMinute() {
        XCTAssertEqual(TimeOfDayEdit.carried(from: 9 * 60 + 5, by: 5, hourHeight: 64), 9 * 60 + 5)
    }

    func testACarriedBlockStaysInsideTheDay() {
        XCTAssertEqual(TimeOfDayEdit.carried(from: 60, by: -500, hourHeight: 64), 0)
        XCTAssertEqual(TimeOfDayEdit.carried(from: 23 * 60, by: 500, hourHeight: 64), 23 * 60 + 45)
    }
}
