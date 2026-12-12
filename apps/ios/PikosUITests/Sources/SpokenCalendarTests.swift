import XCTest

/// The calendar as VoiceOver reads it.
final class SpokenCalendarTests: PikosUITestCase {
    private var weekday: String { Date().formatted(.dateTime.weekday(.wide)) }

    // qa: IOS-165:2
    func testInThreeDaysBlocksAndBarsSayTheirDayInsideNamedColumnsAndABandCountsWhatItHides() {
        launch(with: [
            "Dentist today at 10am for 1h", "Pay rent today", "Early swim today at 3am for 30m",
            "Early run today at 4am for 30m",
        ])
        allowNotificationsIfAsked()
        openCalendarOnThreeDays()

        let column = app.otherElements[Date().formatted(.dateTime.weekday(.wide).month(.wide).day())].firstMatch
        XCTAssertTrue(column.exists(within: Self.timeout), "today's column is a group of its own")
        let block = column.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Dentist, \(weekday), 10:00"))
        XCTAssertTrue(block.firstMatch.exists(within: Self.timeout), "and holds the block, which says its day")
        XCTAssertTrue(app.buttons["Pay rent, \(weekday), all day"].firstMatch.exists(within: Self.timeout))

        let band = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Early hours'")).firstMatch
        XCTAssertTrue(band.exists(within: Self.timeout))
        wait(until: { band.value as? String == "2 pages hidden" })
    }

    // qa: IOS-168
    func testPagingTheCalendarSaysWhichDaysNowShow() {
        openCalendarOnThreeDays()
        let day = { (offset: Int) in Calendar.current.date(byAdding: .day, value: offset, to: Date())! }
        let range = { (first: Date, last: Date) in
            let start = first.formatted(.dateTime.month(.abbreviated).day())
            let sameMonth = Calendar.current.isDate(first, equalTo: last, toGranularity: .month)
            return "\(start) to " + last.formatted(sameMonth ? .dateTime.day() : .dateTime.month(.abbreviated).day())
        }

        app.buttons["Next"].firstMatch.tap()
        wait(until: { self.spokenFeedback() == [range(day(3), day(5))] })
        app.buttons["Today"].firstMatch.tap()
        wait(until: { self.spokenFeedback().last == range(day(0), day(2)) })
    }

    private func openCalendarOnThreeDays() {
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].exists(within: Self.timeout))
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch.tap()
        app.buttons["Three days"].firstMatch.tap()
    }
}
