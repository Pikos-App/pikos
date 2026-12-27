import XCTest

@testable import PikosSupport

/// The cases `dateMoveWords.test.ts` holds the desktop to.
final class MoveWordsTests: XCTestCase {
    private let today = "2026-09-14"
    private let us = Locale(identifier: "en_US")
    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        calendar.locale = us
        return calendar
    }

    private func words(from: String?, to start: String, until end: String? = nil) -> String {
        MoveWords.page(from: from, start: start, end: end, today: today, calendar: calendar, locale: us)
    }

    func testAMoveNamesOnlyWhatChanged() {
        XCTAssertEqual(words(from: "2026-09-14T09:00:00", to: "2026-09-15T09:00:00"), "moved to tomorrow")
        XCTAssertEqual(words(from: "2026-09-15T09:00:00", to: "2026-09-15T15:00:00"), "moved to 3:00pm")
        XCTAssertEqual(words(from: "2026-09-14T09:00:00", to: "2026-09-15T15:00:00"), "moved to tomorrow, 3:00pm")
        XCTAssertEqual(words(from: nil, to: "2026-09-14T15:00:00"), "moved to today, 3:00pm")
        XCTAssertEqual(words(from: "2026-09-14T09:00:00", to: "2026-09-14"), "moved to today")
    }

    func testAChangedEndIsNotCalledAMove() {
        let three = "2026-09-14T15:00:00"
        XCTAssertEqual(words(from: three, to: three, until: "2026-09-14T16:30:00"), "now ends at 4:30pm")
        XCTAssertEqual(words(from: three, to: three, until: "2026-09-15T01:00:00"), "now ends tomorrow, 1:00am")
        XCTAssertEqual(words(from: today, to: today, until: "2026-09-15"), "now ends tomorrow")
        XCTAssertEqual(words(from: today, to: today), "now lasts one day")
        XCTAssertEqual(words(from: three, to: three), "no longer has an end time")
    }

    func testAFurtherDayIsNamedByItsWeekdayAndDate() {
        let further = words(from: today, to: "2026-09-18")
        XCTAssertTrue(further.contains("Fri"), further)
        XCTAssertTrue(further.contains("18"), further)
    }

    func testASeriesSaysWhichDatesMovedOrChanged() {
        let nine = "2026-09-14T09:00:00"
        let ten = "2026-09-14T10:00:00"
        XCTAssertEqual(
            MoveWords.oneDate(
                of: "Standup", from: nine, start: ten, end: nil, today: today, calendar: calendar, locale: us),
            "This date of “Standup” moved to 10:00am")
        XCTAssertEqual(MoveWords.following(of: "Standup", from: nine, start: ten), "“Standup” moved from this date on")
        XCTAssertEqual(
            MoveWords.following(of: "Standup", from: nine, start: nine), "“Standup” changed from this date on")
        XCTAssertEqual(MoveWords.everyDate(of: "Standup", from: nine, start: ten), "Every date of “Standup” moved")
        XCTAssertEqual(MoveWords.everyDate(of: "Standup", from: nine, start: nine), "Every date of “Standup” changed")
    }
}
