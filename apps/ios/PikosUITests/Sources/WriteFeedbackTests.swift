import XCTest

/// What a change plays once its write lands, from the surfaces that make the same change.
final class WriteFeedbackTests: PikosUITestCase {
    // qa: IOS-134
    func testFinishingAPagePlaysOneSuccessFromARepeatingRowAMenuAndABlock() {
        // Inside the hours the grid always draws.
        let hour = min(max(Calendar.current.component(.hour, from: Date()) + 1, 7), 21)
        let clock = "\(hour % 12 == 0 ? 12 : hour % 12)\(hour < 12 ? "am" : "pm")"
        launch(with: ["Stretch every day", "Water the fern today", "Dentist today at \(clock) for 1h"])
        assertRowExists("Stretch")
        row(titled: "Stretch").buttons["Mark as done"].firstMatch.tap()
        wait(until: { self.playedFeedback() == ["success"] })

        holdForMenu(app.collectionViews.staticTexts["Water the fern"].firstMatch)
        tapInMenu(app.buttons["Complete"].firstMatch)
        wait(until: { self.playedFeedback() == ["success", "success"] })

        app.buttons["Calendar"].firstMatch.tap()
        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        XCTAssertTrue(block.exists(within: Self.timeout), "the page is on the calendar")
        holdForMenu(block)
        tapInMenu(app.buttons["Complete"].firstMatch)
        wait(until: { self.playedFeedback() == ["success", "success", "success"] })
    }

    // qa: IOS-135
    func testAFailedTickPlaysTheErrorWithItsAlertAndNoSuccess() {
        launch(with: ["Buy milk today"])
        assertRowExists("Buy milk")
        alterWorkspace("CREATE TRIGGER refuse BEFORE UPDATE ON pages BEGIN SELECT RAISE(ABORT, 'refused'); END")

        row(titled: "Buy milk").buttons["Mark as done"].firstMatch.tap()

        XCTAssertTrue(app.alerts.firstMatch.exists(within: Self.timeout), "the failure is said")
        wait(until: { self.playedFeedback() == ["error"] })
    }

    // qa: IOS-136
    func testSendingAPageToADayBySwipeAndMoveToTodayEachPlayOneSuccess() {
        launch(with: ["Book the car in today"])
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
        XCTAssertTrue(moveToToday.exists(within: Self.timeout), "the page is overdue")
        moveToToday.tap()
        wait(until: { self.playedFeedback() == ["success", "success"] })
        XCTAssertNotEqual(scheduledStart(titled: "Book the car in"), "2020-01-01")
    }

    // qa: IOS-137
    func testTickingARepeatingPageSaysWhenItComesBackAndAPlainOneSaysNothing() throws {
        launch(with: ["Stretch every day", "Buy milk today"])
        assertRowExists("Buy milk")
        row(titled: "Buy milk").buttons["Mark as done"].firstMatch.tap()
        wait(until: { self.playedFeedback() == ["success"] })

        row(titled: "Stretch").buttons["Mark as done"].firstMatch.tap()
        wait(until: { !self.spokenFeedback().isEmpty })

        XCTAssertEqual(spokenFeedback(), ["Done. Back tomorrow"])
        XCTAssertTrue(movedFeedback().contains("Back tomorrow"), "and its row says so as it leaves")
    }

    // qa: IOS-254
    func testARepeatingPageThatLeavesUpcomingSaysWhenItIsBack() throws {
        let tomorrow = try XCTUnwrap(Calendar.current.date(byAdding: .day, value: 1, to: Date()))
        let weekday = tomorrow.formatted(.dateTime.weekday(.wide).locale(Locale(identifier: "en_US")))
        launch(with: ["Water the ferns every \(weekday)", "Stretch every day"])
        showView("Upcoming")
        assertRowExists("Water the ferns")

        row(titled: "Stretch").buttons["Mark as done"].firstMatch.tap()
        wait(until: { self.spokenFeedback() == ["Done. Back tomorrow"] })
        XCTAssertFalse(movedFeedback().contains("Back tomorrow"), "a row that stays only takes its next date")

        row(titled: "Water the ferns").buttons["Mark as done"].firstMatch.tap()
        let next = try XCTUnwrap(Calendar.current.date(byAdding: .day, value: 8, to: Date()))
        let label = "Back \(next.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated)))"
        wait(until: { self.movedFeedback().contains(label) })
        XCTAssertTrue(row(titled: "Water the ferns").isGone(within: Self.timeout), "it is out of the days shown")
    }
}
