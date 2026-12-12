import XCTest

/// Setting a repeat, and changing one date of it, the dates after it, or all of them.
final class RepeatTests: PikosUITestCase {
    // qa: IOS-179
    func testARepeatingPagesDateOpensWhenAndAsksWhichDatesMove() {
        launch(with: ["Water the plants today every day"])
        openPage("Water the plants")

        app.buttons["When: Today"].firstMatch.tap()
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.exists(within: 5), "the date opens the days")
        tomorrow.tap()

        let allDates = app.buttons["All Dates"].firstMatch
        XCTAssertTrue(allDates.exists(within: 5), "a series asks before it moves")
        XCTAssertTrue(app.buttons["This Date"].exists)
        allDates.tap()

        XCTAssertTrue(app.buttons["When: Tomorrow"].exists(within: 5), "the page is on its new date")
        XCTAssertTrue(app.buttons["Repeat: Every day"].exists, "and repeats as it did")
    }

    // qa: IOS-163, IOS-180
    func testThePagesRepeatChipSaysTheRuleAndChangesIt() {
        launch(with: ["Water the plants today"])
        openPage("Water the plants")

        XCTAssertTrue(app.buttons["When: Today"].exists(within: 5))
        app.buttons["Repeat: Does not repeat"].firstMatch.tap()
        let everyDay = app.buttons["Every day"].firstMatch
        XCTAssertTrue(everyDay.exists(within: 5), "the chip opens Repeat")
        everyDay.tap()

        let daily = app.buttons["Repeat: Every day"].firstMatch
        XCTAssertTrue(daily.exists(within: 5), "the chip reads the rule")
        XCTAssertEqual(storedRule(titled: "Water the plants"), "FREQ=DAILY;INTERVAL=1")

        daily.tap()
        let weekday = app.buttons["Every weekday"].firstMatch
        XCTAssertTrue(weekday.exists(within: 5))
        weekday.tap()

        XCTAssertTrue(app.buttons["Repeat: Every weekday"].exists(within: 5), "and follows a change to it")
    }

    // qa: IOS-07:3
    /// The desktop's week-of-the-month preset and an end, both saved and read back through the rule layer.
    func testAMonthlyWeekdayRepeatWithAnEndIsKept() {
        launch(with: ["Book club today"])
        assertRowExists("Book club")

        openRepeat("Book club")
        let preset = app.buttons.matching(
            NSPredicate(format: "label MATCHES 'Every month on the .+ [A-Z][a-z]+day'")
        ).firstMatch
        XCTAssertTrue(preset.exists(within: Self.timeout), "the week-of-the-month preset is offered")
        let presetLabel = preset.label
        preset.tap()
        XCTAssertTrue(preset.isGone(within: Self.timeout), "a preset applies on the tap and closes the sheet")

        openRepeat("Book club")
        let ends = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Ends'")).firstMatch
        scrollRepeatSheet(to: ends)
        XCTAssertTrue(ends.exists(within: Self.timeout), "a repeating page can say when it stops")
        ends.tap()
        app.buttons["After"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["10 times"].exists(within: Self.timeout))
        app.buttons["Done"].firstMatch.tap()

        openRepeat("Book club")
        XCTAssertTrue(app.buttons[presetLabel].exists(within: Self.timeout))
        let end = app.staticTexts["10 times"]
        scrollRepeatSheet(to: end)
        XCTAssertTrue(end.exists(within: Self.timeout), "the end is still there on reopening")
    }

    // qa: IOS-98
    func testTickingALaterPastDateOfARepeatAsksTheMacsQuestion() {
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].exists(within: Self.timeout))
        app.buttons["Previous"].firstMatch.tap()
        app.buttons["Previous"].firstMatch.tap()
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Standup")
        app.buttons["Repeat: Does not repeat"].firstMatch.tap()
        app.buttons["Every day"].firstMatch.tap()
        app.buttons["Add"].firstMatch.tap()
        allowNotificationsIfAsked()
        app.buttons["Next"].firstMatch.tap()

        let blocks = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Standup'"))
        XCTAssertTrue(blocks.firstMatch.exists(within: Self.timeout), "yesterday's date of the series")
        let block = blocks.allElementsBoundByIndex.first(where: \.isHittable) ?? blocks.firstMatch
        holdForMenu(block)
        let complete = app.buttons["Complete this one"].firstMatch
        XCTAssertTrue(complete.exists(within: Self.timeout))
        XCTAssertTrue(complete.isEnabled, "a later date before today can be ticked")
        tapInMenu(complete)

        let justThisOne = app.buttons["Just this one"].firstMatch
        XCTAssertTrue(justThisOne.exists(within: 5), "the earlier open day makes it ask")
        XCTAssertTrue(app.buttons["This and everything before today"].exists)
        let title = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Mark “Standup” done for'")).firstMatch
        XCTAssertTrue(title.exists, "the Mac's title, naming the day")
        justThisOne.tap()

        XCTAssertTrue(justThisOne.isGone(within: Self.timeout))
    }

    // qa: IOS-105
    func testNoDateOnARepeatingPageEndsTheRepeatAndUndoBringsItBack() {
        launch(with: ["Stretch every day"])
        showView("Inbox")
        assertRowExists("Stretch")
        let date = app.buttons["When: Today"].firstMatch
        XCTAssertTrue(date.exists(within: Self.timeout), "the repeating page is on today")
        date.tap()

        let noDate = app.buttons["No date"].firstMatch
        XCTAssertTrue(noDate.exists(within: 5), "a repeating page offers No date")
        noDate.tap()

        XCTAssertTrue(date.isGone(within: Self.timeout), "the page has no date")
        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.exists(within: 5), "and the notice offers the repeat back")
        undo.tap()

        XCTAssertTrue(app.buttons["When: Today"].firstMatch.exists(within: Self.timeout), "Undo gives the date back")
    }

    // qa: IOS-17
    /// Deleting a series asks this date or all of them; deleting one keeps the series.
    func testDeletingARepeatingPageAsksAndCanDeleteJustOneDate() {
        launch(with: ["Standup every day at 9am"])
        showView("Upcoming")
        allowNotificationsIfAsked()
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        holdForMenu(title)
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.exists(within: Self.timeout))
        tapInMenu(delete)

        let thisDate = app.buttons["Delete This Date"].firstMatch
        XCTAssertTrue(thisDate.exists(within: 5), "a series asks before it goes")
        XCTAssertTrue(app.buttons["Delete All Dates"].exists)
        thisDate.tap()
        XCTAssertTrue(app.buttons["Undo"].exists(within: 5), "the one date offers itself back")
        XCTAssertTrue(app.collectionViews.staticTexts["Standup"].firstMatch.exists, "and the series is still there")
    }

    // qa: IOS-86:3
    func testARepeatingPageSentToTomorrowMovesJustThatDate() {
        launch(with: ["Standup every day at 9am"])
        showView("Upcoming")
        allowNotificationsIfAsked()
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        holdForMenu(title)
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.exists(within: Self.timeout), "a repeating page can be sent to a day")
        tapInMenu(tomorrow)
        let thisDate = app.buttons["This Date"].firstMatch
        XCTAssertTrue(thisDate.exists(within: 5), "a series asks before it moves")
        XCTAssertTrue(app.buttons["All Dates"].exists)
        XCTAssertFalse(
            app.buttons["This and Following"].exists, "the series' first date has nothing before it to keep")
        thisDate.tap()

        let moved = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "moved to Tomorrow")).firstMatch
        XCTAssertTrue(moved.exists(within: 5), "the notice says one date moved")
        let standups = app.collectionViews.staticTexts.matching(identifier: "Standup")
        let twoRows = XCTNSPredicateExpectation(predicate: NSPredicate(format: "count == 2"), object: standups)
        XCTAssertEqual(
            XCTWaiter.wait(for: [twoRows], timeout: 5), .completed,
            "the moved date is a page of its own beside the series, which goes on")
    }

    // qa: IOS-103
    func testALaterDateSentBackToTomorrowWithThisAndFollowingSplitsTheSeries() {
        launch(with: ["Standup every day at 9am"])
        showView("Upcoming")
        allowNotificationsIfAsked()
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        for _ in 0..<2 {
            holdForMenu(title)
            let complete = app.buttons["Complete"].firstMatch
            XCTAssertTrue(complete.exists(within: Self.timeout))
            tapInMenu(complete)
            XCTAssertTrue(complete.isGone(within: Self.timeout))
        }

        holdForMenu(title)
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.exists(within: Self.timeout))
        tapInMenu(tomorrow)
        let following = app.buttons["This and Following"].firstMatch
        XCTAssertTrue(following.exists(within: 5), "a date after the first can split the series there")
        XCTAssertTrue(app.buttons["This Date"].exists)
        XCTAssertTrue(app.buttons["All Dates"].exists)
        following.tap()

        XCTAssertTrue(
            app.staticTexts["“Standup” moved from this date on"].exists(within: 5),
            "the notice says the rest of the series moved")
        XCTAssertEqual(
            pageColumn(
                "(SELECT COUNT(*) FROM page_recurrence_rules r JOIN pages p ON p.id = r.page_id WHERE p.title = pages.title)",
                titled: "Standup"),
            "2", "the series is two now: the dates kept, and a copy repeating from tomorrow")
    }

    // qa: IOS-86:3
    func testARepeatingPageSentToTomorrowWithAllDatesMovesTheSeries() {
        launch(with: ["Standup every day at 9am"])
        showView("Upcoming")
        allowNotificationsIfAsked()
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        holdForMenu(title)
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.exists(within: Self.timeout))
        tapInMenu(tomorrow)
        let allDates = app.buttons["All Dates"].firstMatch
        XCTAssertTrue(allDates.exists(within: 5), "a series asks before it moves")
        allDates.tap()

        XCTAssertTrue(
            app.staticTexts["Every date of “Standup” moved"].exists(within: 5),
            "the notice says the whole series moved")
        XCTAssertEqual(
            app.collectionViews.staticTexts.matching(identifier: "Standup").count, 1,
            "no date was split off: the series moved as one")
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        let tomorrowDay = Calendar.current.date(byAdding: .day, value: 1, to: Date()).map { formatter.string(from: $0) }
        XCTAssertEqual(
            scheduledStart(titled: "Standup"), tomorrowDay.map { $0 + "T09:00:00" },
            "and the series now starts tomorrow, still at 9")
    }

    // qa: IOS-86:3
    func testARepeatingPageGivenADayInTheWhenSheetAsksOnceTheSheetCloses() {
        launch(with: ["Standup every day at 9am"])
        showView("Upcoming")
        allowNotificationsIfAsked()
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        holdForMenu(title)
        let when = app.buttons["When"].firstMatch
        XCTAssertTrue(when.exists(within: Self.timeout))
        tapInMenu(when)
        app.buttons["Pick a date…"].firstMatch.tap()
        let nextWeek = app.buttons["Next week"].firstMatch
        XCTAssertTrue(nextWeek.exists(within: 5))
        nextWeek.tap()

        let thisDate = app.buttons["This Date"].firstMatch
        XCTAssertTrue(thisDate.exists(within: 5), "the question follows the sheet rather than being lost with it")
        thisDate.tap()
        let moved = app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "This date of “Standup” moved")).firstMatch
        XCTAssertTrue(moved.exists(within: 5), "and the one date moves")
    }

    private func openRepeat(_ title: String) {
        holdForMenu(app.collectionViews.staticTexts[title].firstMatch)
        let repeatItem = app.buttons["Repeat…"].firstMatch
        XCTAssertTrue(repeatItem.exists(within: Self.timeout))
        tapInMenu(repeatItem)
    }

    /// Scroll the repeat sheet until it shows `element`. The page list is behind it, so the sheet's own
    /// list is found by a row it has.
    private func scrollRepeatSheet(to element: XCUIElement) {
        let sheet = app.collectionViews.containing(.button, identifier: "Every day").firstMatch
        XCTAssertTrue(sheet.exists(within: Self.timeout), "the repeat sheet opens")
        for _ in 0..<6 where !element.exists { sheet.swipeUp() }
    }
}
