import XCTest

/// Adding a page through Quick Add: its typed line, its chips and where the page lands.
final class QuickAddTests: PikosUITestCase {
    // qa: IOS-91
    func testQuickAddsChipsReadAsTheMacsAndSetARepeatAndATag() {
        launch(with: ["Fix the gate #home"])
        showView("Inbox")
        assertRowExists("Fix the gate")

        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        let chips = ["When: No date", "Repeat: Does not repeat", "Priority: No priority", "Tags: No tags"]
            .map { app.buttons[$0].firstMatch }
        for chip in chips {
            XCTAssertTrue(chip.exists(within: 5), "\(chip.label) shows")
        }
        for (chip, next) in zip(chips, chips.dropFirst()) {
            // By their middles, since neighbours' touch areas overlap.
            let isOnALaterLine = next.frame.midY > chip.frame.maxY
            XCTAssertTrue(isOnALaterLine || next.frame.midX > chip.frame.maxX, "in the Mac's order")
        }
        XCTAssertFalse(app.buttons["Add time"].exists, "a page with no date has no time to set")

        input.tap()
        input.typeText("Water the plants")
        chips[1].tap()
        app.buttons["Every day"].firstMatch.tap()
        XCTAssertTrue(app.buttons["When: Today"].exists(within: 5), "a repeat starts today")
        XCTAssertTrue(app.buttons["Repeat: Every day"].exists)
        app.buttons["Tags: No tags"].firstMatch.tap()
        app.buttons["#home"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Tags: #home"].exists(within: 5))
        app.buttons["Add"].firstMatch.tap()

        let settled = expectation(
            for: NSPredicate { _, _ in
                self.storedRule(titled: "Water the plants")?.contains("FREQ=DAILY") == true
                    && self.storedTags(titled: "Water the plants") == "home"
            }, evaluatedWith: nil)
        wait(for: [settled], timeout: 5)
    }

    // qa: IOS-74
    func testPickingADayByHandTakesTheTypedDayOutOfTheLine() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Fix the sink tomorrow")
        let when = app.buttons["When: Tomorrow"].firstMatch
        XCTAssertTrue(when.exists(within: 5), "the typed day is read")

        when.tap()
        app.buttons["Today"].firstMatch.tap()
        XCTAssertTrue(app.buttons["When: Today"].exists(within: 5))
        XCTAssertEqual(
            (input.value as? String)?.trimmingCharacters(in: .whitespaces), "Fix the sink",
            "the typed day leaves the line")
        app.buttons["Add"].firstMatch.tap()

        assertRowExists("Fix the sink", "and the page is on the day picked")
    }

    // qa: IOS-187
    func testAPageIsAddedWithATimeFromTheDrawerAndACustomRepeatThatEnds() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Water")

        app.buttons["When: Today"].firstMatch.tap()
        app.buttons["Pick a date…"].firstMatch.tap()
        XCTAssertTrue(textInput("Type a date").exists(within: 5), "the When sheet opens")
        app.buttons["Tomorrow"].firstMatch.tap()
        XCTAssertTrue(app.buttons["When: Tomorrow"].exists(within: 5))

        app.buttons["Add time"].firstMatch.tap()
        let typedTime = textInput("Type a time")
        XCTAssertTrue(typedTime.exists(within: 5), "the day drawer opens")
        typedTime.tap()
        typedTime.typeText("3pm for 45m")
        let onItsDay = app.descendants(matching: .any)["Page on its day"].firstMatch
        XCTAssertEqual(onItsDay.label, "Water", "with the page being written on it")
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Time: 3–3:45pm"].exists(within: 5))

        XCTAssertTrue(app.keyboards.firstMatch.exists(within: 5), "the keyboard comes back")
        app.typeText(" plants")
        XCTAssertEqual(input.value as? String, "Water plants", "to the end of the line")

        app.buttons["Repeat: Does not repeat"].firstMatch.tap()
        let form = app.collectionViews.containing(.button, identifier: "Every day").firstMatch
        XCTAssertTrue(form.exists(within: 5), "the Repeat sheet opens")
        func scroll(to element: XCUIElement) {
            for _ in 0..<6 where !element.isHittable { app.collectionViews.element(boundBy: app.collectionViews.count - 1).swipeUp() }
        }
        let custom = app.buttons["Custom…"].firstMatch
        scroll(to: custom)
        custom.tap()
        let interval = app.steppers["Every week"].firstMatch
        scroll(to: interval)
        interval.buttons["Increment"].firstMatch.tap()
        let ends = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Ends'")).firstMatch
        scroll(to: ends)
        ends.tap()
        app.buttons["After"].firstMatch.tap()
        let count = app.staticTexts["10 times"].firstMatch
        XCTAssertTrue(count.exists(within: 5))
        XCTAssertFalse(app.keyboards.firstMatch.exists, "the line's keyboard stays down under the sheet")
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Repeat: Every 2 weeks for 10 times"].exists(within: 5))

        app.buttons["Add"].firstMatch.tap()
        wait { self.storedRule(titled: "Water plants") == "FREQ=WEEKLY;INTERVAL=2;COUNT=10" }
        XCTAssertEqual(scheduledStart(titled: "Water plants"), "\(tomorrow)T15:00:00")
        XCTAssertEqual(pageColumn("scheduled_end", titled: "Water plants"), "\(tomorrow)T15:45:00")
    }

    // qa: IOS-188
    func testATypedTimeAndRepeatFillTheChipsAndOneChangedByHandWins() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Stretch every day at 9am")
        let time = app.buttons["Time: 9:00am"].firstMatch
        XCTAssertTrue(time.exists(within: 5))
        XCTAssertTrue(app.buttons["Repeat: Every day"].exists)

        time.tap()
        let typedTime = textInput("Type a time")
        XCTAssertTrue(typedTime.exists(within: 5))
        typedTime.tap()
        typedTime.typeText("7am\n")
        XCTAssertTrue(app.buttons["Time: 7:00am"].exists(within: 5))
        XCTAssertTrue(app.buttons["Repeat: Every day"].exists, "the typed repeat stays")
        app.buttons["Add"].firstMatch.tap()

        wait { self.storedRule(titled: "Stretch") == "FREQ=DAILY" }
        XCTAssertEqual(scheduledStart(titled: "Stretch")?.suffix(9), "T07:00:00", "the hand's time, on the line's repeat")
    }

    private var tomorrow: String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        return Calendar.current.date(byAdding: .day, value: 1, to: Date()).map(formatter.string(from:)) ?? ""
    }

    // qa: IOS-75
    func testASubtitleAndABodyWrittenInQuickAddAreThePagesOwn() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Trip notes today")
        let subtitle = textInput("Subtitle")
        subtitle.tap()
        subtitle.typeText("For the weekend")
        tapIntoBody()
        XCTAssertFalse(
            app.webViews.firstMatch.staticTexts["Start writing"].exists,
            "VoiceOver doesn't read the empty body's placeholder as its text")
        app.typeText("Pack the charger")
        app.buttons["Add"].firstMatch.tap()

        openPage("Trip notes")
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the charger"].exists(within: Self.timeout),
            "what was written in the editor opens as the page's body, typed up to the tap on Add")
        XCTAssertEqual(textInput("Subtitle").value as? String, "For the weekend", "under its subtitle")
    }

    func testGoingBetweenQuickAddsTitleAndBodyKeepsTheWordsStill() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Trip")
        let body = app.webViews.firstMatch.textViews.firstMatch
        XCTAssertTrue(body.exists(within: Self.timeout), "the editor has loaded")
        let top = body.settledFrame().minY

        tapIntoBody()
        XCTAssertTrue(app.buttons["Hide keyboard"].exists(within: 5), "the body has the caret")
        XCTAssertEqual(body.settledFrame().minY, top, accuracy: 1, "an empty body stays where it was")
        app.typeText("Pack the charger")
        XCTAssertTrue(app.webViews.firstMatch.staticTexts["Pack the charger"].exists(within: 5))

        input.tap()
        XCTAssertTrue(app.buttons["When: Today"].exists(within: 5), "the title has the caret")
        app.typeText("notes")
        XCTAssertTrue((input.value as? String)?.contains("notes") ?? false, "and takes the typing")
        XCTAssertEqual(body.settledFrame().minY, top, accuracy: 1, "and so does a written one")

        tapIntoBody()
        XCTAssertTrue(app.buttons["Hide keyboard"].exists(within: 5))
        XCTAssertEqual(body.settledFrame().minY, top, accuracy: 1)
        app.typeText(" and the map")
        XCTAssertTrue(app.webViews.firstMatch.staticTexts["Pack the charger and the map"].exists(within: 5))
    }

    // qa: IOS-331
    func testATapTakesTheKeyboardToTheBodyWhenItsCaretIsReportedLate() {
        app.terminate()
        app.launchEnvironment["PIKOS_CARET_REPORT_DELAY_MS"] = "300"
        app.launch()
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Trip notes today")

        tapIntoBody()
        waitForNoKeyboard(in: input)
        app.typeText("Pack the charger")
        let subtitle = textInput("Subtitle")
        subtitle.tap()
        subtitle.typeText("For the weekend")
        tapIntoBody()
        waitForNoKeyboard(in: subtitle)
        app.typeText(" and the map")
        app.buttons["Add"].firstMatch.tap()

        openPage("Trip notes")
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the charger and the map"].exists(within: Self.timeout))
        XCTAssertEqual(textInput("Subtitle").value as? String, "For the weekend")

        for (field, words) in [("Title", " and a torch"), ("Subtitle", " and a tent")] {
            textInput(field).tap()
            tapIntoBody()
            XCTAssertTrue(app.buttons["Hide keyboard"].exists(within: 5))
            app.typeText(words)
            app.buttons["Hide keyboard"].firstMatch.tap()
            XCTAssertTrue(textInput(field).exists(within: Self.timeout))
        }
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the charger and the map and a torch and a tent"].exists(within: 5))
    }

    private func waitForNoKeyboard(in field: XCUIElement) {
        wait(until: { !((field.value(forKey: "hasKeyboardFocus") as? Bool) ?? true) })
        XCTAssertTrue(app.buttons["Hide keyboard"].exists(within: 5), "the body has it")
    }

    func testABodyWrittenInQuickAddComesBackWhenItsEditorEnds() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Trip notes today")
        let subtitle = textInput("Subtitle")
        subtitle.tap()
        subtitle.typeText("For the weekend\n")
        XCTAssertTrue(app.buttons["Bold"].firstMatch.exists(within: Self.timeout), "the body has the keyboard")
        app.typeText("Pack the charger")
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: Self.timeout), "the app is put away")

        endEditorProcess()
        app.activate()
        waitForTheEditorToReturn()

        XCTAssertTrue(app.webViews.firstMatch.staticTexts["Pack the charger"].exists(within: Self.timeout))
        app.buttons["Add"].firstMatch.tap()
        assertRowExists("Trip notes")
        wait(until: { self.storedBody(titled: "Trip notes")?.contains("Pack the charger") ?? false })
    }

    // qa: IOS-224
    func testReturnInQuickAddsSubtitleGoesToTheBody() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Trip notes today")
        let subtitle = textInput("Subtitle")
        subtitle.tap()
        subtitle.typeText("For the weekend\n")
        wait(until: { !((subtitle.value(forKey: "hasKeyboardFocus") as? Bool) ?? true) })
        app.typeText("Pack the charger")

        XCTAssertEqual(subtitle.value as? String, "For the weekend")
        XCTAssertTrue(app.webViews.firstMatch.staticTexts["Pack the charger"].exists(within: Self.timeout))
    }

    // qa: IOS-117
    func testAHalfTypedQuickAddIsOfferedAgainAfterTheSystemEndsTheApp() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Trip notes today")
        let subtitle = textInput("Subtitle")
        subtitle.tap()
        subtitle.typeText("For the weekend")
        tapIntoBody()
        app.typeText("Pack the charger")

        endInBackgroundAndRelaunch()

        app.buttons["New page"].firstMatch.tap()
        XCTAssertTrue(textInput("What needs doing?").exists(within: Self.timeout))
        XCTAssertEqual(textInput("What needs doing?").value as? String, "Trip notes today")
        XCTAssertEqual(textInput("Subtitle").value as? String, "For the weekend")
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the charger"].exists(within: Self.timeout),
            "the body typed up to leaving is there too")
        app.buttons["Cancel"].firstMatch.tap()

        endInBackgroundAndRelaunch()

        app.buttons["New page"].firstMatch.tap()
        XCTAssertTrue(textInput("Subtitle").exists(within: Self.timeout))
        XCTAssertNotEqual(textInput("Subtitle").value as? String, "For the weekend", "a cancelled page isn't offered")
    }

    // qa: IOS-227
    func testAPageThatCouldNotBeSavedStaysInQuickAddToTryAgain() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Trip notes today")
        let subtitle = textInput("Subtitle")
        subtitle.tap()
        subtitle.typeText("For the weekend")
        tapIntoBody()
        app.typeText("Pack the charger")
        alterWorkspace("CREATE TRIGGER refuse BEFORE INSERT ON pages BEGIN SELECT RAISE(ABORT, 'refused'); END")

        app.buttons["Add"].firstMatch.tap()
        dismissTheFailureOverQuickAdd()
        XCTAssertEqual(textInput("What needs doing?").value as? String, "Trip notes today")
        XCTAssertEqual(textInput("Subtitle").value as? String, "For the weekend")
        XCTAssertTrue(app.webViews.firstMatch.staticTexts["Pack the charger"].exists)

        app.buttons["Hide keyboard"].firstMatch.tap()
        app.buttons["When: Today"].firstMatch.tap()
        app.buttons["Tomorrow"].firstMatch.tap()
        XCTAssertTrue(app.buttons["When: Tomorrow"].exists(within: 5))
        app.buttons["Add"].firstMatch.tap()
        dismissTheFailureOverQuickAdd()
        XCTAssertTrue(app.buttons["When: Tomorrow"].exists, "a day picked by hand is kept too")
        XCTAssertEqual(playedFeedback(), ["error", "error"], "no success is felt for a page that wasn't saved")

        alterWorkspace("DROP TRIGGER refuse")
        app.buttons["Add"].firstMatch.tap()
        wait(until: { self.storedBody(titled: "Trip notes")?.contains("Pack the charger") ?? false })
        XCTAssertEqual(pageColumn("subtitle", titled: "Trip notes"), "For the weekend")
        XCTAssertEqual(scheduledStart(titled: "Trip notes"), tomorrow)
        XCTAssertEqual(pageColumn("(SELECT count(*) FROM pages p WHERE p.title = pages.title)", titled: "Trip notes"), "1")
        wait(until: { !self.app.buttons["Cancel"].exists })
    }

    func testAPageIsNotSavedWithoutItsSubtitle() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Trip notes today")
        let subtitle = textInput("Subtitle")
        subtitle.tap()
        subtitle.typeText("For the weekend")
        alterWorkspace(
            """
            CREATE TRIGGER refuse BEFORE UPDATE ON pages WHEN NEW.subtitle = 'For the weekend'
                BEGIN SELECT RAISE(ABORT, 'refused'); END
            """)

        app.buttons["Add"].firstMatch.tap()
        dismissTheFailureOverQuickAdd()
        XCTAssertEqual(textInput("Subtitle").value as? String, "For the weekend")

        alterWorkspace("DROP TRIGGER refuse")
        app.buttons["Add"].firstMatch.tap()
        assertRowExists("Trip notes")
        XCTAssertEqual(pageColumn("subtitle", titled: "Trip notes"), "For the weekend")
        XCTAssertEqual(pageColumn("(SELECT count(*) FROM pages p WHERE p.title = pages.title)", titled: "Trip notes"), "1")
    }

    func testAPageSavedWithoutItsPrioritySaysSoOnceTheSheetHasClosed() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Trip notes today")
        app.buttons["Priority: No priority"].firstMatch.tap()
        app.buttons["High"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Priority: High"].exists(within: 5))
        alterWorkspace(
            """
            CREATE TRIGGER refuse BEFORE UPDATE ON pages WHEN NEW.priority <> OLD.priority
                BEGIN SELECT RAISE(ABORT, 'refused'); END
            """)

        app.buttons["Add"].firstMatch.tap()

        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.exists(within: Self.timeout), "the failure is said")
        alert.buttons["OK"].tap()
        assertRowExists("Trip notes")
        XCTAssertFalse(app.buttons["Cancel"].exists, "the page is saved, so it isn't offered to add again")
    }

    private func dismissTheFailureOverQuickAdd(file: StaticString = #filePath, line: UInt = #line) {
        dismissTheFailure(file: file, line: line)
        XCTAssertTrue(
            textInput("What needs doing?").exists(within: 5), "the page is still being written", file: file, line: line)
    }

    // qa: IOS-02
    func testQuickAddCreatesAPageThatAppearsInTheList() {
        quickAdd("Buy milk today")
        assertRowExists("Buy milk", "the parsed title, not the raw line")
    }

    // qa: IOS-03
    /// A page typed while a folder is showing lands in that folder, not in the Inbox out of sight.
    func testAPageAddedFromAFolderLandsInThatFolder() {
        app.buttons["Switch view"].firstMatch.tap()
        let newFolder = app.buttons["New folder"].firstMatch
        XCTAssertTrue(newFolder.exists(within: Self.timeout))
        newFolder.tap()
        app.typeText("Errands\n")
        XCTAssertTrue(
            app.buttons["Switch view"].firstMatch.exists(within: Self.timeout),
            "naming the folder in place opens it")

        quickAdd("Buy stamps")
        assertRowExists("Buy stamps", "the new page is in the folder on screen")
        XCTAssertFalse(app.buttons["View"].exists, "and no notice points somewhere else")
    }

    /// A dated page added from a list says when it landed, and View opens the calendar on that day.
    func testAPageAddedForTomorrowSaysSoAndViewShowsItOnTheCalendar() {
        quickAdd("Dentist tomorrow at 3pm")
        XCTAssertTrue(app.staticTexts["Added for tomorrow, 3:00pm"].exists(within: Self.timeout))

        app.buttons["View"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].exists(within: Self.timeout), "the calendar is on screen")
        let block = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        XCTAssertTrue(block.exists(within: Self.timeout), "on the day the page landed")
    }

    // qa: IOS-54
    /// A line with no date added in Upcoming is dated today, Upcoming's first day, so it stays in view.
    func testAPageAddedInUpcomingStaysInUpcoming() {
        showView("Upcoming")
        quickAdd("Call the plumber")
        assertRowExists("Call the plumber", "the new page is in the view on screen")
    }

    // qa: IOS-256
    func testQuickAddSwipedAwayKeepsItsChipsAndTypingOverItsWordsStartsAgain() throws {
        app.buttons["New page"].firstMatch.tap()
        var line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        line.tap()
        line.typeText("Fix the sink")
        app.buttons["Priority: No priority"].firstMatch.tap()
        app.buttons["High"].firstMatch.tap()
        app.buttons["When: Today"].firstMatch.tap()
        app.buttons["Tomorrow"].firstMatch.tap()
        XCTAssertTrue(app.buttons["When: Tomorrow"].exists(within: 5))

        swipeQuickAddAway()
        app.buttons["New page"].firstMatch.tap()

        line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        XCTAssertEqual(line.value as? String, "Fix the sink")
        XCTAssertTrue(app.buttons["Priority: High"].exists, "the chips set by hand are back too")
        XCTAssertTrue(app.buttons["When: Tomorrow"].exists)

        app.typeText("Call the bank")
        XCTAssertEqual(line.value as? String, "Call the bank", "the kept words were selected")
        XCTAssertTrue(app.buttons["Priority: No priority"].exists(within: 5), "and their chips go with them")
        XCTAssertTrue(app.buttons["When: Today"].exists)
        app.buttons["Add"].firstMatch.tap()
        assertRowExists("Call the bank")

        app.buttons["New page"].firstMatch.tap()
        XCTAssertTrue(line.exists(within: Self.timeout))
        XCTAssertNotEqual(line.value as? String, "Call the bank", "an added page isn't offered")
    }

    private func swipeQuickAddAway() {
        let bar = app.navigationBars["New page"].firstMatch
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.98)))
        XCTAssertTrue(bar.isGone(within: Self.timeout), "the sheet is swiped away")
    }

    // qa: IOS-257
    func testQuickAddsDateChipNamesALaterDayByItsWeekday() throws {
        let day = try XCTUnwrap(Calendar.current.date(byAdding: .day, value: 4, to: Date()))
        let typed = day.formatted(.dateTime.month(.abbreviated).day().locale(Locale(identifier: "en_US")))
        let label = day.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        app.buttons["New page"].firstMatch.tap()
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        line.tap()
        line.typeText("Fix the sink \(typed)")

        XCTAssertTrue(app.buttons["When: \(label)"].exists(within: 5))
    }
}
