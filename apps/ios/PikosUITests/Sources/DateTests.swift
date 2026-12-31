import XCTest

/// The day, time, length and reminder of a page that doesn't repeat.
final class DateTests: PikosUITestCase {
    // qa: IOS-06
    func testAReminderSetInThePageHeaderIsKept() {
        launch(with: ["Call the dentist today at 11pm"])
        assertRowExists("Call the dentist")
        app.collectionViews.staticTexts["Call the dentist"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout))

        let chip = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reminders:'")).firstMatch
        XCTAssertTrue(chip.exists(within: Self.timeout), "a scheduled page shows its reminders")
        chip.tap()
        XCTAssertTrue(app.buttons["At the time"].exists(within: Self.timeout), "leads read as the Mac's do")
        app.buttons["30 minutes before"].firstMatch.tap()
        XCTAssertTrue(
            app.buttons["Reminders: 30 min"].exists(within: Self.timeout), "the chip names the new lead")

        app.navigationBars.buttons.firstMatch.tap()
        app.collectionViews.staticTexts["Call the dentist"].firstMatch.tap()
        XCTAssertTrue(
            app.buttons["Reminders: 30 min"].exists(within: Self.timeout), "and it is still there on reopening")
    }

    // qa: IOS-274
    func testAShortDayBesideALongerTimeIsReadWhole() {
        launch(with: ["Call the dentist today at 10:30pm"])
        openPage("Call the dentist")

        let folder = app.buttons["Folder: Inbox"].firstMatch
        let date = app.buttons["When: Today"].firstMatch
        let time = app.buttons["Time: 10:30pm"].firstMatch
        let reminder = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reminders:'")).firstMatch
        XCTAssertTrue(reminder.exists(within: Self.timeout))
        XCTAssertEqual(time.frame.midY, reminder.frame.midY, accuracy: 2, "both on one line, so the gap can be read")

        // A cut day leaves the width it was measured at empty after the time.
        let gap = date.frame.minX - folder.frame.maxX
        XCTAssertEqual(reminder.frame.minX - time.frame.maxX, gap, accuracy: 2, "the day takes all the width it needs")
    }

    // qa: IOS-95
    func testALengthPickedInTheTimeDrawerSetsTheEndAndPickedAgainTakesItAway() {
        openPageAtThree()
        app.buttons["Page options"].firstMatch.tap()
        app.buttons["When"].firstMatch.tap()
        app.buttons["Pick a time…"].firstMatch.tap()

        let hour = app.buttons["Lasts 1h"].firstMatch
        XCTAssertTrue(hour.exists(within: 5), "a timed page is offered the Mac's lengths")
        let onItsDay = app.descendants(matching: .any)["Page on its day"].firstMatch
        XCTAssertEqual(onItsDay.value as? String, "3pm")

        hour.tap()
        XCTAssertEqual(onItsDay.value as? String, "3–4pm", "a length sets an end")

        hour.tap()
        XCTAssertEqual(onItsDay.value as? String, "3pm", "the same length again takes it away")
    }

    // qa: IOS-147
    func testAPagesTimeIsTypedAndItsDateChangedApart() {
        openPageAtThree()
        app.buttons["Time: 3:00pm"].firstMatch.tap()
        let line = app.textFields["Type a time"].firstMatch
        XCTAssertTrue(line.exists(within: 5), "the time opens a drawer with a line to type in")
        line.tap()
        line.typeText("9:05 for 45m\n")

        let time = app.buttons["Time: 9:05–9:50am"].firstMatch
        XCTAssertTrue(time.exists(within: 5), "an exact time and length, with no dragging")
        XCTAssertEqual(scheduledStart(titled: "Pay the rent"), "\(storedDay(0))T09:05:00")

        // Between 9:05 and 9:50 the chip says the page is on now, not Today.
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'When: '")).firstMatch.tap()
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.exists(within: 5), "the date opens the days")
        tomorrow.tap()

        wait { self.scheduledStart(titled: "Pay the rent") == "\(self.storedDay(1))T09:05:00" }
        XCTAssertTrue(time.exists, "the day moved and the time stayed")
    }

    // qa: IOS-148
    func testAPageIsCarriedTappedAndDrawnOutOnItsDayInTheTimeDrawer() {
        openPageAtThree()
        app.buttons["Time: 3:00pm"].firstMatch.tap()
        let onItsDay = app.descendants(matching: .any)["Page on its day"].firstMatch
        XCTAssertTrue(onItsDay.exists(within: 5), "the drawer opens scrolled to the page")

        let block = onItsDay.settledFrame()
        let hour: CGFloat = 64
        XCTAssertLessThan(block.height, hour, "VoiceOver outlines the page, not its whole day")
        let held = CGPoint(x: block.midX, y: block.midY)
        TouchPath(stops: [
            .init(point: held, hold: 0.6),
            .init(point: CGPoint(x: held.x, y: held.y + hour), hold: 0.3),
        ]).perform()
        XCTAssertEqual(onItsDay.value as? String, "4pm", "held and carried an hour down")

        let threeOClock = CGPoint(x: block.midX, y: block.minY + 2)
        TouchPath(stops: [.init(point: threeOClock, hold: 0.05)]).perform()
        XCTAssertEqual(onItsDay.value as? String, "3pm", "a tap on an hour puts it there")

        let fiveOClock = CGPoint(x: block.midX, y: block.minY + 2 + hour * 2)
        TouchPath(stops: [
            .init(point: fiveOClock, hold: 0.6),
            .init(point: CGPoint(x: fiveOClock.x, y: fiveOClock.y + hour * 0.875), hold: 0.3),
        ]).perform()
        XCTAssertEqual(onItsDay.value as? String, "5–6pm", "empty grid held and drawn out sets a length")

        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Time: 5–6pm"].exists(within: 5), "and it saves on closing")
    }

    // qa: IOS-149
    func testAnAllDayPageIsGivenATimeAndMadeAllDayAgain() {
        launch(with: ["Pay the rent today"])
        openPage("Pay the rent")
        app.buttons["Add time"].firstMatch.tap()
        let line = app.textFields["Type a time"].firstMatch
        XCTAssertTrue(line.exists(within: 5))
        line.tap()
        line.typeText("3pm\n")

        let time = app.buttons["Time: 3:00pm"].firstMatch
        XCTAssertTrue(time.exists(within: 5), "the page is at a time on the day it had")
        time.tap()
        app.buttons["All day"].firstMatch.tap()

        XCTAssertTrue(app.buttons["Add time"].exists(within: 5))
        XCTAssertEqual(scheduledStart(titled: "Pay the rent"), storedDay(0), "the time goes and the day stays")
    }

    // qa: IOS-80
    func testTappingARowsDateOffersDaysToMoveThePageTo() {
        launch(with: ["Water the plants today"])
        showView("Inbox")
        assertRowExists("Water the plants")
        let date = app.buttons["When: Today"].firstMatch
        XCTAssertTrue(date.exists(within: Self.timeout), "the row's date is a control")
        date.tap()

        XCTAssertTrue(app.buttons["Next week"].exists(within: 5), "the date offers days")
        XCTAssertTrue(app.buttons["Pick a date…"].exists, "and any other day")
        app.buttons["Tomorrow"].firstMatch.tap()

        XCTAssertTrue(app.buttons["When: Tomorrow"].exists(within: 5), "the page moves to the day picked")
        XCTAssertFalse(app.navigationBars["Water the plants"].exists, "without opening the page")
    }

    // qa: IOS-129
    func testNoDateOffersAPagesDateBack() {
        launch(with: ["Water the plants today at 11:30pm"])
        showView("Inbox")
        assertRowExists("Water the plants")
        let before = scheduledStart(titled: "Water the plants")
        XCTAssertNotNil(before)

        row(titled: "Water the plants").buttons.matching(NSPredicate(format: "label BEGINSWITH 'When: '")).firstMatch.tap()
        let noDate = app.buttons["No date"].firstMatch
        XCTAssertTrue(noDate.exists(within: 5))
        noDate.tap()

        XCTAssertTrue(app.staticTexts["“Water the plants” no longer has a date"].exists(within: 5))
        XCTAssertNil(scheduledStart(titled: "Water the plants"))
        app.buttons["Undo"].firstMatch.tap()
        wait(until: { self.scheduledStart(titled: "Water the plants") == before })
    }

    // qa: IOS-243
    func testMovingAPageTwiceUndoesToWhereItStarted() {
        launch(with: ["Water the plants in 10 days at 11:30pm"])
        showView("Inbox")
        assertRowExists("Water the plants")
        app.terminate()
        app.launchEnvironment["PIKOS_NOTICE_WAITS"] = "1"
        app.launch()
        showView("Inbox")
        assertRowExists("Water the plants")
        let before = scheduledStart(titled: "Water the plants")
        XCTAssertNotNil(before)

        let date = row(titled: "Water the plants").buttons
            .matching(NSPredicate(format: "label BEGINSWITH 'When: '")).firstMatch
        // Two choices that never name the same day, whatever today is.
        for choice in ["This weekend", "Next week"] {
            let last = scheduledStart(titled: "Water the plants")
            date.tap()
            let button = app.buttons[choice].firstMatch
            XCTAssertTrue(button.exists(within: 5))
            button.tap()
            wait(until: { self.scheduledStart(titled: "Water the plants") != last })
            let moved = NSPredicate(format: "label BEGINSWITH %@", "“Water the plants” moved to ")
            XCTAssertTrue(app.staticTexts.matching(moved).firstMatch.exists(within: 5))
        }

        XCTAssertEqual(app.buttons.matching(identifier: "Undo").count, 1, "two moves keep one notice")
        app.buttons["Undo"].firstMatch.tap()
        wait(until: { self.scheduledStart(titled: "Water the plants") == before })
    }

    func testAnUndatedPagesHeaderOffersADate() {
        launch(with: ["Sort the receipts"])
        showView("Inbox")
        assertRowExists("Sort the receipts")
        app.collectionViews.staticTexts["Sort the receipts"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout))

        let schedule = app.buttons["When: No date"].firstMatch
        XCTAssertTrue(schedule.exists(within: Self.timeout), "a page with no date can be given one")
        schedule.tap()
        app.buttons["Tomorrow"].firstMatch.tap()

        XCTAssertTrue(schedule.isGone(within: Self.timeout), "the page now has a date")
        let reminders = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reminders:'")).firstMatch
        XCTAssertTrue(reminders.exists(within: Self.timeout), "and the header shows what a dated page does")
    }

    private func openPageAtThree() {
        launch(with: ["Pay the rent today at 3pm"])
        openPage("Pay the rent")
    }

    // qa: IOS-255
    func testATypedDateIsReadBackBeforeReturnAndWordsThatAreNoDateLeaveNoneBehind() throws {
        launch(with: ["Pay the rent today"])
        openPage("Pay the rent")
        app.buttons["When: Today"].firstMatch.tap()
        let line = textInput("Type a date")
        XCTAssertTrue(line.exists(within: 5))
        line.tap()
        line.typeText("tomorrow 4pm")
        let readBack = app.staticTexts["Tomorrow, 4:00pm"].firstMatch
        XCTAssertTrue(readBack.exists(within: 5), "the line says what it reads, ahead of Return")
        XCTAssertEqual(scheduledStart(titled: "Pay the rent"), storedDay(0), "and nothing is saved yet")

        line.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 12) + "zzz")
        XCTAssertTrue(app.staticTexts["No date in that yet"].exists(within: 5))
        XCTAssertFalse(readBack.exists)
        app.buttons["Done"].firstMatch.tap()

        XCTAssertTrue(app.buttons["When: Today"].exists(within: 5))
        XCTAssertEqual(scheduledStart(titled: "Pay the rent"), storedDay(0), "the date it had is kept")
    }
}
