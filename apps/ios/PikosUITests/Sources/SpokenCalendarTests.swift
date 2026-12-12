import XCTest

/// The calendar as VoiceOver reads it.
final class SpokenCalendarTests: PikosUITestCase {
    private var weekday: String { Date().formatted(.dateTime.weekday(.wide)) }

    // qa: IOS-165:3
    func testInThreeDaysABlockSaysItsDayInsideAColumnNamedForIt() {
        quickAdd("Dentist today at 10am for 1h")
        allowNotificationsIfAsked()
        openCalendar(span: "Three days")

        let column = app.otherElements[Date().formatted(.dateTime.weekday(.wide).month(.wide).day())].firstMatch
        XCTAssertTrue(column.waitForExistence(timeout: Self.timeout), "today's column is a group of its own")
        let block = column.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Dentist, \(weekday), 10:00"))
        XCTAssertTrue(block.firstMatch.waitForExistence(timeout: Self.timeout), "and holds the block, which says its day")
    }

    // qa: IOS-165:3
    func testAnAllDayBarSaysItIsAllDayAndWhetherItIsDone() {
        quickAdd("Pay rent today")
        openCalendar(span: "One day")
        let open = app.buttons["Pay rent, all day"].firstMatch
        XCTAssertTrue(open.waitForExistence(timeout: Self.timeout), "one day on screen needs no weekday")

        holdForMenu(open)
        tapInMenu(app.buttons["Complete"].firstMatch)
        XCTAssertTrue(app.buttons["Pay rent, all day, done"].firstMatch.waitForExistence(timeout: Self.timeout))

        chooseSpan("Three days")
        XCTAssertTrue(
            app.buttons["Pay rent, \(weekday), all day, done"].firstMatch.waitForExistence(timeout: Self.timeout))
    }

    // qa: IOS-165:3
    func testAFoldedBandSaysHowManyPagesItHides() {
        quickAdd("Early swim today at 3am for 30m")
        allowNotificationsIfAsked()
        quickAdd("Early run today at 4am for 30m")
        openCalendar(span: "One day")

        let band = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Early hours'")).firstMatch
        XCTAssertTrue(band.waitForExistence(timeout: Self.timeout))
        wait(until: { band.value as? String == "2 pages hidden" })
    }

    // qa: IOS-166
    func testABlockInUpNextSaysWhenItIsDone() {
        showView("Inbox")
        let hour = Calendar.current.component(.hour, from: Date())
        let soon = hour >= 22 ? "11:30pm" : hour + 1 < 12 ? "\(hour + 1)am" : hour == 11 ? "12pm" : "\(hour - 11)pm"
        quickAdd("Call the bank today at \(soon)")
        allowNotificationsIfAsked()
        quickAdd("Water the fern today at \(soon)")

        let blocks = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Call the bank, '"))
        XCTAssertTrue(blocks.firstMatch.waitForExistence(timeout: Self.timeout))
        holdForMenu(blocks.firstMatch)
        tapInMenu(app.buttons["Complete"].firstMatch)
        wait(until: { self.pageColumn("status", titled: "Call the bank") == "done" })

        let done = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Call the bank, ' AND label ENDSWITH ', done'"))
        XCTAssertTrue(done.firstMatch.waitForExistence(timeout: Self.timeout))
    }

    // qa: IOS-168
    func testPagingTheCalendarSaysWhichDaysNowShow() {
        openCalendar(span: "Three days")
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

    private func openCalendar(span: String) {
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].waitForExistence(timeout: Self.timeout))
        if span != "One day" { chooseSpan(span) }
    }

    private func chooseSpan(_ span: String) {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch.tap()
        app.buttons[span].firstMatch.tap()
    }
}
