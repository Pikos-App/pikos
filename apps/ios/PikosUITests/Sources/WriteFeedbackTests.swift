import XCTest

/// What a change plays once its write lands, from the surfaces that make the same change.
final class WriteFeedbackTests: PikosUITestCase {
    // qa: IOS-134
    func testFinishingAPagePlaysOneSuccessFromARepeatingRowAMenuAndABlock() {
        quickAdd("Stretch every day")
        assertRowExists("Stretch")
        row(titled: "Stretch").buttons["Mark as done"].firstMatch.tap()
        wait(until: { self.playedFeedback() == ["success"] })

        quickAdd("Water the fern today")
        assertRowExists("Water the fern")
        holdForMenu(app.collectionViews.staticTexts["Water the fern"].firstMatch)
        tapInMenu(app.buttons["Complete"].firstMatch)
        wait(until: { self.playedFeedback() == ["success", "success"] })

        // Inside the hours the grid always draws.
        let hour = min(max(Calendar.current.component(.hour, from: Date()) + 1, 7), 21)
        let clock = "\(hour % 12 == 0 ? 12 : hour % 12)\(hour < 12 ? "am" : "pm")"
        quickAdd("Dentist today at \(clock) for 1h")
        allowNotificationsIfAsked()
        assertRowExists("Dentist")
        app.buttons["Calendar"].firstMatch.tap()
        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        XCTAssertTrue(block.waitForExistence(timeout: Self.timeout), "the page is on the calendar")
        holdForMenu(block)
        tapInMenu(app.buttons["Complete"].firstMatch)
        wait(until: { self.playedFeedback() == ["success", "success", "success"] })
    }

    // qa: IOS-135
    func testAFailedTickPlaysTheErrorWithItsAlertAndNoSuccess() {
        quickAdd("Buy milk today")
        assertRowExists("Buy milk")
        alterWorkspace("CREATE TRIGGER refuse BEFORE UPDATE ON pages BEGIN SELECT RAISE(ABORT, 'refused'); END")

        row(titled: "Buy milk").buttons["Mark as done"].firstMatch.tap()

        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: Self.timeout), "the failure is said")
        wait(until: { self.playedFeedback() == ["error"] })
    }

    // qa: IOS-136
    func testSendingAPageToADayBySwipeAndMoveToTodayEachPlayOneSuccess() {
        quickAdd("Book the car in today")
        assertRowExists("Book the car in")
        row(titled: "Book the car in").swipeLeft()
        app.collectionViews.buttons["Tomorrow"].firstMatch.tap()
        wait(until: { self.playedFeedback() == ["success"] })

        alterWorkspace(
            """
            UPDATE page_schedules SET scheduled_start = '2020-01-01'
                WHERE page_id = (SELECT id FROM pages WHERE title = 'Book the car in');
            UPDATE pages SET scheduled_start = '2020-01-01' WHERE title = 'Book the car in'
            """)
        endInBackgroundAndRelaunch()
        let moveToToday = app.buttons["Move to today"].firstMatch
        XCTAssertTrue(moveToToday.waitForExistence(timeout: Self.timeout), "the page is overdue")
        moveToToday.tap()
        wait(until: { self.playedFeedback() == ["success", "success"] })
        XCTAssertNotEqual(scheduledStart(titled: "Book the car in"), "2020-01-01")
    }

    // qa: IOS-137
    func testTickingARepeatingPageSaysWhenItComesBackAndAPlainOneSaysNothing() throws {
        quickAdd("Stretch every day")
        assertRowExists("Stretch")
        quickAdd("Buy milk today")
        assertRowExists("Buy milk")
        row(titled: "Buy milk").buttons["Mark as done"].firstMatch.tap()
        wait(until: { self.playedFeedback() == ["success"] })

        row(titled: "Stretch").buttons["Mark as done"].firstMatch.tap()
        wait(until: { !self.spokenFeedback().isEmpty })

        let tomorrow = try XCTUnwrap(Calendar.current.date(byAdding: .day, value: 1, to: Date()))
        let label = tomorrow.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
        XCTAssertEqual(spokenFeedback(), ["Done. Next: \(label)"])
    }
}
