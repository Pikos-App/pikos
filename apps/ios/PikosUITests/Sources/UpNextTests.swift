import XCTest

/// The day that rises under the list while a page is lifted, and the pages dropped on it.
final class UpNextTests: PikosUITestCase {
    // qa: IOS-12:2
    func testDraggingAPageOntoTheDayGivesItATime() {
        launch(with: ["Plan the offsite today"], animated: true)
        let title = app.collectionViews.staticTexts["Plan the offsite"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))

        // Where the day has risen to by the time the finger arrives: it opens to six hours on lift.
        let window = app.windows.firstMatch.frame
        let playedBefore = playedFeedback()
        TouchPath(stops: [
            .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2),
            besideTheMenu(of: title),
            .init(point: CGPoint(x: window.width * 0.6, y: window.height * 0.8), hold: 0.8),
        ]).perform()

        XCTAssertTrue(
            app.buttons["Undo"].exists(within: 5), "the drop schedules the page and offers it back")
        XCTAssertEqual(playedFeedback(), playedBefore + ["light tap"], "and is felt once")
        XCTAssertTrue(app.staticTexts["Drop on an hour"].isGone(within: Self.timeout), "and the day settles back")
    }

    // qa: IOS-85
    func testDroppingATimedPageOnTheDaysAllDayRowMakesItAllDayToday() {
        launch(with: ["Call the bank today at 11:59pm"], animated: true)
        showView("Inbox")
        let title = app.collectionViews.staticTexts["Call the bank"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        let allDayRow = app.descendants(matching: .any)["All day today"].firstMatch
        XCTAssertFalse(allDayRow.exists, "the row waits for a lift")

        // Where the row is can only be read while a page is up, so the first lift is let go over the list.
        let lifted: [TouchPath.Stop] = [
            .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2), besideTheMenu(of: title),
        ]
        var rowFrame = CGRect.zero
        TouchPath(stops: lifted + [.init(point: CGPoint(x: title.frame.midX, y: title.frame.midY + 120), hold: 3)]).perform(whileDown: {
            XCTAssertTrue(allDayRow.exists(within: 3), "the lift opens the row")
            rowFrame = allDayRow.settledFrame()
        })
        XCTAssertTrue(allDayRow.isGone(within: Self.timeout))
        waitForThePageToFlyBack()
        TouchPath(stops: lifted + [.init(point: CGPoint(x: rowFrame.midX, y: rowFrame.midY), hold: 0.8)]).perform()

        XCTAssertTrue(
            app.staticTexts["“Call the bank” moved to today"].exists(within: 5),
            "the drop makes the page all-day today, where an hour would have named its time")
        XCTAssertTrue(
            allDayRow.isGone(within: Self.timeout), "and the day settles back")
    }

    // qa: IOS-13
    /// A drag that ends anywhere but the day must not leave the day waiting for a drop.
    func testALiftedPageLetGoOverTheListLeavesTheDayAsItWas() {
        launch(with: ["Plan the offsite today"], animated: true)
        let title = app.collectionViews.staticTexts["Plan the offsite"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))

        let window = app.windows.firstMatch.frame
        TouchPath(stops: [
            .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2),
            besideTheMenu(of: title),
            .init(point: CGPoint(x: window.width * 0.6, y: window.height * 0.8), hold: 0.6),
            .init(point: CGPoint(x: window.width * 0.5, y: window.height * 0.35), hold: 0.5),
        ]).perform(whileDown: {
            XCTAssertTrue(app.staticTexts["Drop on an hour"].exists(within: 3), "the lift opens the day")
        })

        XCTAssertTrue(
            app.staticTexts["Drop on an hour"].isGone(within: Self.timeout), "the day stops waiting for a drop")
        XCTAssertFalse(app.buttons["Undo"].exists, "and nothing was scheduled")
        XCTAssertFalse(app.buttons["Tomorrow"].exists, "a drag, not a hold that opened the menu")
    }

    // qa: IOS-296
    func testALiftSaysWhenTodayCannotBeReadAndStillTakesTheDrop() {
        launch(with: ["Standup every day at 9am", "Order the paint"], animated: true)
        showView("Inbox")
        assertRowExists("Order the paint")
        app.terminate()
        alterWorkspace("ALTER TABLE page_schedules RENAME COLUMN rule_id TO rule_id_away")
        app.launch()
        dismissTheFailure()
        showView("Inbox")
        dismissTheFailure()
        let title = app.collectionViews.staticTexts["Order the paint"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        XCTAssertFalse(app.staticTexts["Couldn’t load today"].exists, "nothing is said until a lift")

        lift(title) {
            XCTAssertTrue(app.staticTexts["Couldn’t load today"].exists(within: 3), "a day with no pages isn't a free one")
            alterWorkspace("ALTER TABLE page_schedules RENAME COLUMN rule_id_away TO rule_id")
        }
        wait(until: { self.scheduledStart(titled: "Order the paint") != nil })

        lift(title) {
            XCTAssertTrue(app.staticTexts["Drop on an hour"].exists(within: 3), "the drop read today again")
        }
    }

    // qa: IOS-340
    func testTheDayStaysWhileAPageIsHeldOverTheListAndRisesAgainOnTheNextLift() {
        launch(with: ["Plan the offsite today"], animated: true)
        let title = app.collectionViews.staticTexts["Plan the offsite"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        let day = app.staticTexts["Drop on an hour"].firstMatch

        for _ in 0..<2 {
            TouchPath(stops: [
                .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2),
                besideTheMenu(of: title),
                .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY + 120), hold: 5),
            ]).perform(whileDown: {
                Thread.sleep(forTimeInterval: 5.5)
                XCTAssertTrue(day.exists, "the day waits for as long as the page is held")
            })
            XCTAssertTrue(day.isGone(within: Self.timeout), "and goes once it's let go")
            waitForThePageToFlyBack()
        }
    }

    // qa: IOS-339
    func testTheInboxAndAFolderShowNoDayUntilAPageIsLiftedOntoAnHour() {
        launch(with: ["Order the paint"], inFolders: ["Garden": ["Weed the beds"]], animated: true)
        let day = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Up next'")).firstMatch

        for (view, page) in [("Inbox", "Order the paint"), ("Garden", "Weed the beds")] {
            showView(view)
            let title = app.collectionViews.staticTexts[page].firstMatch
            XCTAssertTrue(title.exists(within: Self.timeout))
            XCTAssertFalse(day.exists(within: 1), "\(view) is all list")

            lift(title) {
                XCTAssertTrue(day.exists(within: 3), "the lift opens the day over \(view)")
            }
            wait(until: { self.scheduledStart(titled: page)?.hasPrefix("\(self.storedDay(0))T") == true })
            XCTAssertTrue(day.isGone(within: Self.timeout), "and it goes once the page has its hour")
        }
    }

    /// Until a page let go over the list is back in its row, a hold there scrolls instead of lifting.
    private func waitForThePageToFlyBack() {
        Thread.sleep(forTimeInterval: 1.5)
    }

    /// Carries a row onto the day's hours and lets go.
    private func lift(_ title: XCUIElement, whileDown: () -> Void) {
        let window = app.windows.firstMatch.frame
        TouchPath(stops: [
            .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2),
            besideTheMenu(of: title),
            .init(point: CGPoint(x: window.width * 0.6, y: window.height * 0.8), hold: 3),
        ]).perform(whileDown: whileDown)
    }
}
