import XCTest

/// What a change plays once its write lands, from the surfaces that make the same change.
final class WriteFeedbackTests: PikosUITestCase {
    // qa: IOS-134
    func testFinishingAPagePlaysOneTapFromARepeatingRowAMenuAndABlock() {
        // Inside the hours the grid always draws.
        let hour = min(max(Calendar.current.component(.hour, from: Date()) + 1, 7), 21)
        let clock = "\(hour % 12 == 0 ? 12 : hour % 12)\(hour < 12 ? "am" : "pm")"
        launch(with: ["Stretch every day", "Water the fern today", "Dentist today at \(clock) for 1h"])
        assertRowExists("Stretch")
        row(titled: "Stretch").buttons["Mark as done"].firstMatch.tap()
        wait(until: { self.playedFeedback() == ["tap"] })

        holdForMenu(app.collectionViews.staticTexts["Water the fern"].firstMatch)
        tapInMenu(app.buttons["Complete"].firstMatch)
        wait(until: { self.playedFeedback() == ["tap", "tap"] })

        app.buttons["Calendar"].firstMatch.tap()
        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        XCTAssertTrue(block.exists(within: Self.timeout), "the page is on the calendar")
        holdForMenu(block)
        tapInMenu(app.buttons["Complete"].firstMatch)
        wait(until: { self.playedFeedback() == ["tap", "tap", "success"] })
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
    func testSendingAPageToADayBySwipeAndMoveToTodayEachPlayOneLightTap() {
        launch(with: ["Book the car in today"])
        assertRowExists("Book the car in")
        row(titled: "Book the car in").swipeLeft()
        app.collectionViews.buttons["Tomorrow"].firstMatch.tap()
        wait(until: { self.playedFeedback() == ["light tap"] })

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
        wait(until: { self.playedFeedback() == ["light tap", "light tap"] })
        XCTAssertNotEqual(scheduledStart(titled: "Book the car in"), "2020-01-01")
    }

    // qa: IOS-336
    func testABoxThatStaysPutFillsTealThenSettlesToGrey() {
        launch(with: ["Buy milk today"], animated: true)
        openPage("Buy milk")
        app.buttons["Mark as done"].firstMatch.tap()

        wait(until: { self.movedFeedback().contains("teal") })
        wait(until: { self.movedFeedback().contains("grey") })

        let played = movedFeedback().filter { $0 == "teal" }.count

        endInBackgroundAndRelaunch()
        XCTAssertTrue(app.buttons["Mark as not done"].firstMatch.exists(within: Self.timeout))
        XCTAssertEqual(movedFeedback().filter { $0 == "teal" }.count, played, "one already done draws nothing")
    }

    // qa: IOS-337
    func testUntickingDuringTheHoldKeepsThePageAndARepeatingPagesDate() {
        launch(with: ["Buy milk today", "Stretch every day", "Dentist today"])
        assertRowExists("Dentist")
        let due = scheduledStart(titled: "Stretch")
        XCTAssertNotNil(due)

        for title in ["Buy milk", "Stretch"] {
            let box = row(titled: title).buttons["Mark as done"].firstMatch.frame
            let ticked = movedFeedback().filter { $0 == "teal" }.count
            let center = CGPoint(x: box.midX, y: box.midY)
            TouchPath.tap([center, center], gap: 0.2)
            XCTAssertGreaterThan(movedFeedback().filter { $0 == "teal" }.count, ticked, "it was ticked first")
            wait(until: { self.pageColumn("status", titled: title) == "not_started" })
            XCTAssertTrue(row(titled: title).buttons["Mark as done"].firstMatch.exists(within: Self.timeout), title)
            XCTAssertFalse(movedFeedback().contains("tick"), "and its row never left")
        }

        XCTAssertEqual(scheduledStart(titled: "Stretch"), due, "the date it finished is open again")
    }

    // qa: IOS-338
    func testSkippingAPagePlaysNoFinishingTap() {
        launch(with: ["Buy milk today", "Dentist today"])
        assertRowExists("Buy milk")
        holdForMenu(app.collectionViews.staticTexts["Buy milk"].firstMatch)
        tapInMenu(app.buttons["Skip"].firstMatch)

        wait(until: { self.playedFeedback() == ["light tap"] })
        XCTAssertFalse(movedFeedback().contains("teal"))
    }

    // qa: IOS-137
    func testTickingARepeatingPageSaysWhenItComesBackAndAPlainOneSaysNothing() throws {
        launch(with: ["Stretch every day", "Buy milk today"])
        assertRowExists("Buy milk")
        row(titled: "Buy milk").buttons["Mark as done"].firstMatch.tap()
        wait(until: { self.playedFeedback() == ["tap"] })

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
