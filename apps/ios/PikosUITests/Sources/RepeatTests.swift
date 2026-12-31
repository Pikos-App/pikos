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

        let allDates = app.buttons["All dates"].firstMatch
        XCTAssertTrue(allDates.exists(within: 5), "a series asks before it moves")
        XCTAssertTrue(app.buttons["This date"].exists)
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
        launch(with: ["Standup \(day(-2)) every day"])
        assertRowExists("Standup")
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].exists(within: Self.timeout))
        showCalendarDay(-1)

        let blocks = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Standup'"))
        XCTAssertTrue(blocks.firstMatch.exists(within: Self.timeout), "yesterday's date of the series")
        let block = blocks.allElementsBoundByIndex.first(where: \.isHittable) ?? blocks.firstMatch
        holdForMenu(block)
        let complete = app.buttons["Complete"].firstMatch
        XCTAssertTrue(complete.exists(within: Self.timeout))
        XCTAssertTrue(complete.isEnabled, "a later date before today can be ticked")
        tapInMenu(complete)

        let thisDate = app.buttons["This date"].firstMatch
        XCTAssertTrue(thisDate.exists(within: 5), "the earlier open day makes it ask")
        XCTAssertTrue(app.buttons["All 2 open days"].exists)
        XCTAssertTrue(
            app.staticTexts["Complete “Standup” for \(shortDay(-1))?"].exists, "the Mac's title, naming yesterday")
        thisDate.tap()

        XCTAssertTrue(thisDate.isGone(within: Self.timeout))
    }

    // qa: IOS-195
    func testTickingAnOverdueRepeatAsksHowFarItGoesInTheListInSearchAndOnThePage() {
        launch(with: ["Feed the fern \(day(-4)) every day"])
        assertRowExists("Feed the fern")
        XCTAssertEqual(scheduledStart(titled: "Feed the fern"), day(-4))

        row(titled: "Feed the fern").buttons["Mark as done"].firstMatch.tap()
        choose("This date")
        wait(until: { self.scheduledStart(titled: "Feed the fern") == self.day(-3) })

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("fern")
        let result = app.buttons["Feed the fern"].firstMatch
        XCTAssertTrue(result.exists(within: Self.timeout))
        tapTheCheckboxOnScreen()
        choose("This date")
        wait(until: { self.scheduledStart(titled: "Feed the fern") == self.day(-2) })

        result.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout))
        tapTheCheckboxOnScreen()
        choose("All 2 open days")
        wait(until: { self.scheduledStart(titled: "Feed the fern") == self.day(0) })
    }

    // qa: IOS-347
    func testTickingAnOpenRepeatingPageSaysWhichDateIsDoneAndThatTheNextIsShowing() {
        launch(with: ["Water the plants \(day(-1)) every day"])
        openPage("Water the plants")

        tapTheCheckboxOnScreen()
        let first = app.staticTexts["\(shortDay(-1)) is done. This is the next one: today"].firstMatch
        XCTAssertTrue(first.exists(within: Self.timeout), "the date ticked is said to be done")
        XCTAssertTrue(app.buttons["When: Today"].exists, "over the date now showing")

        tapTheCheckboxOnScreen()
        let second = app.staticTexts["\(shortDay(0)) is done. This is the next one: tomorrow"].firstMatch
        XCTAssertTrue(second.exists(within: Self.timeout), "the next tick says its own date")
        XCTAssertFalse(first.exists)

        app.buttons["When: Tomorrow"].firstMatch.tap()
        app.buttons["Next week"].firstMatch.tap()
        choose("All dates")
        XCTAssertTrue(second.isGone(within: Self.timeout), "a date set by hand takes the line away")
    }

    // qa: IOS-235
    func testSkippingAnOverdueRepeatAsksHowFarItGoesAndUndoBringsEveryDateBack() {
        launch(with: ["Water the plants \(day(-2)) every day"])
        assertRowExists("Water the plants")

        holdForMenu(app.collectionViews.staticTexts["Water the plants"].firstMatch)
        tapInMenu(app.buttons["Skip"].firstMatch)
        XCTAssertTrue(app.buttons["This date"].exists(within: 5))
        XCTAssertTrue(app.staticTexts["Skip “Water the plants” on \(shortDay(-2))?"].exists)
        choose("All 2 open days")

        XCTAssertTrue(app.staticTexts["Skipped 2 dates of “Water the plants”"].exists(within: Self.timeout))
        XCTAssertEqual(pagesStarting(day(-2), status: "skipped"), "1")
        XCTAssertEqual(pagesStarting(day(-1), status: "skipped"), "1")
        XCTAssertEqual(pagesStarting(day(0)), "1", "the series is on today")

        app.buttons["Undo"].firstMatch.tap()
        wait(until: { self.pagesStarting(self.day(-2)) == "1" })
        XCTAssertEqual(pagesStarting(day(-1), status: "skipped"), "0")
    }

    // qa: IOS-236:2
    func testALaterDateSkippedOnTheCalendarStaysThereAndReopeningItGivesItBack() {
        launch(with: ["Water the plants today every day"])
        assertRowExists("Water the plants")
        openCalendar(daysAhead: 1)

        holdTheBar()
        tapInMenu(app.buttons["Skip"].firstMatch)
        let skipped = app.buttons.matching(
            NSPredicate(format: "label BEGINSWITH 'Water the plants, all day' AND label ENDSWITH 'skipped'")
        ).firstMatch
        XCTAssertTrue(skipped.exists(within: Self.timeout), "the date stays drawn")
        XCTAssertEqual(pagesStarting(day(1), status: "skipped"), "1")
        XCTAssertEqual(pagesStarting(day(0)), "1", "today's date is still open")
        XCTAssertNil(deletedDates, "a skipped date isn't a deleted one")

        holdForMenu(skipped)
        tapInMenu(app.buttons["Reopen"].firstMatch)
        XCTAssertTrue(skipped.isGone(within: Self.timeout))
        XCTAssertEqual(pagesStarting(day(1), status: "skipped"), "0")
        XCTAssertEqual(pagesStarting(day(1)), "0", "the series has the date again, not a page of its own")
    }

    // qa: IOS-236:2
    func testReopeningASkippedDateFromItsOwnPageLeavesThePage() {
        launch(with: ["Water the plants \(day(-1)) every day"])
        assertRowExists("Water the plants")
        holdForMenu(app.collectionViews.staticTexts["Water the plants"].firstMatch)
        tapInMenu(app.buttons["Skip"].firstMatch)
        XCTAssertTrue(app.staticTexts["Skipped “Water the plants”"].exists(within: Self.timeout))
        app.buttons["Completed"].firstMatch.tap()
        let reopen = app.buttons["Reopen"].firstMatch
        XCTAssertTrue(reopen.exists(within: Self.timeout))

        app.collectionViews.staticTexts.matching(identifier: "Water the plants").allElementsBoundByIndex.last?.tap()
        let title = textInput("Title")
        XCTAssertTrue(title.exists(within: Self.timeout))
        app.buttons.matching(identifier: "Reopen").allElementsBoundByIndex.last(where: \.isHittable)?.tap()

        XCTAssertTrue(title.isGone(within: Self.timeout), "the date's page went back to its series")
        XCTAssertEqual(pagesStarting(day(-1)), "1", "which is on that date again")
    }

    // qa: IOS-182
    func testALaterDateOnTheCalendarHasTheListsMenuAndMovesTakesATimeAndDeletesAlone() {
        launch(with: ["Water the plants today every day"])
        let title = app.collectionViews.staticTexts["Water the plants"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        holdForMenu(title)
        assertMenu(names: shortDay(0))
        XCTAssertTrue(app.buttons["Complete"].firstMatch.isEnabled)
        tapInMenu(app.buttons["Complete"].firstMatch)
        wait(until: { self.scheduledStart(titled: "Water the plants") == self.day(1) })

        openCalendar(daysAhead: 2)
        holdTheBar()
        assertMenu(names: shortDay(2))
        XCTAssertTrue(menuText("Complete waits for its earlier open day.").exists)
        XCTAssertFalse(app.buttons["Complete"].firstMatch.isEnabled, "a date after today waits for the one before it")

        tapInMenu(whenItem)
        tapInMenu(app.buttons["Pick a time…"].firstMatch)
        let typedTime = textInput("Type a time")
        XCTAssertTrue(typedTime.exists(within: Self.timeout), "the day drawer opens")
        typedTime.tap()
        typedTime.typeText("3pm")
        app.buttons["Done"].firstMatch.tap()
        choose("This date")
        wait(until: { self.pagesStarting(self.day(2) + "T15:00:00") == "1" })

        showCalendarDay(3)
        holdTheBar()
        tapInMenu(app.buttons["Today"].firstMatch)
        choose("This date")
        wait(until: { self.pagesStarting(self.day(0), status: "not_started") == "1" })

        showCalendarDay(4)
        holdTheBar()
        scrollTheMenuToItsEnd()
        tapInMenu(app.buttons["Delete"].firstMatch)
        choose("Delete this date")
        wait(until: { self.deletedDates == self.day(4) })
        XCTAssertEqual(storedRule(titled: "Water the plants"), "FREQ=DAILY", "and the series goes on")
    }

    // qa: IOS-185
    func testAConnectedCalendarsDateCanBeRemovedFromPikosAndNotMoved() {
        launch(with: ["Water the plants today every day"])
        XCTAssertTrue(app.staticTexts["Water the plants"].firstMatch.exists(within: Self.timeout))
        alterWhileAway(
            """
            INSERT INTO sync_account (id, provider, display_name, auth_kind, created_at, updated_at)
            VALUES ('account', 'caldav', 'Work', 'basic', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
            INSERT INTO page_sync (id, page_id, account_id, provider, calendar_id, external_id, ical_uid, created_at)
            SELECT 'link', id, 'account', 'caldav', 'work', 'plants', 'plants', created_at
            FROM pages WHERE title = 'Water the plants'
            """)

        openCalendar(daysAhead: 1)
        holdTheBar()
        let remove = app.buttons["Remove this date from Pikos"].firstMatch
        XCTAssertTrue(remove.exists(within: 5))
        XCTAssertTrue(app.buttons["Complete"].firstMatch.isEnabled, "a calendar's date is finished on its own day")
        XCTAssertFalse(app.buttons["Tomorrow"].exists)
        XCTAssertFalse(whenItem.exists)
        XCTAssertFalse(repeatItem.exists)
        XCTAssertFalse(app.buttons["Delete"].exists)
        tapInMenu(remove)
        wait(until: { self.deletedDates == self.day(1) })
    }

    // qa: IOS-183
    func testALaterDatesRepeatAndNoDateActOnTheWholeSeriesFromItsFirstDate() {
        launch(with: ["Water the plants today every day"])
        openCalendar(daysAhead: 1)

        holdTheBar()
        tapInMenu(repeatItem)
        let weekday = Date().formatted(.dateTime.weekday(.wide))
        XCTAssertTrue(
            app.buttons["Every week on \(weekday)"].exists(within: 5), "the presets are named from the series' first day")
        app.buttons["Done"].firstMatch.tap()

        holdTheBar()
        tapInMenu(whenItem)
        let noDate = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'No date'")).firstMatch
        XCTAssertTrue(noDate.exists(within: 5))
        tapInMenu(noDate)
        wait(until: { self.scheduledStart(titled: "Water the plants") == nil })

        app.buttons["Undo"].firstMatch.tap()
        wait(until: { self.scheduledStart(titled: "Water the plants") == self.day(0) })
        XCTAssertEqual(storedRule(titled: "Water the plants"), "FREQ=DAILY;INTERVAL=1")
    }

    // qa: IOS-251
    func testMoveToTodayTakesADailySeriesAlongOnceAndUndoPutsItsMissedDatesBack() {
        launch(with: ["Floss \(day(-3)) every day"])
        assertRowExists("Floss")

        app.buttons["Move to today"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Moved 1 repeating page to today"].exists(within: Self.timeout))
        wait(until: { self.scheduledStart(titled: "Floss") == self.day(0) })
        XCTAssertTrue(app.buttons["Move to today"].firstMatch.isGone(within: Self.timeout), "Overdue is empty")
        XCTAssertEqual(app.collectionViews.staticTexts.matching(identifier: "Floss").count, 1)

        app.buttons["Undo"].firstMatch.tap()
        wait(until: { self.scheduledStart(titled: "Floss") == self.day(-3) })

        holdForMenu(row(titled: "Floss"))
        tapInMenu(app.buttons["Today"].firstMatch)
        XCTAssertTrue(app.staticTexts["“Floss” moved to today"].exists(within: Self.timeout), "a row's Today asks nothing")
        wait(until: { self.scheduledStart(titled: "Floss") == self.day(0) })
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
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        holdForMenu(title)
        scrollTheMenuToItsEnd()
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.exists(within: Self.timeout))
        tapInMenu(delete)

        let thisDate = app.buttons["Delete this date"].firstMatch
        XCTAssertTrue(thisDate.exists(within: 5), "a series asks before it goes")
        XCTAssertTrue(app.buttons["Delete all dates"].exists)
        thisDate.tap()
        XCTAssertTrue(app.buttons["Undo"].exists(within: 5), "the one date offers itself back")
        XCTAssertTrue(app.collectionViews.staticTexts["Standup"].firstMatch.exists, "and the series is still there")
    }

    // qa: IOS-86:3
    func testARepeatingPageSentToTomorrowMovesJustThatDate() {
        launch(with: ["Standup today every day at 9am"])
        showView("Upcoming")
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        holdForMenu(title)
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.exists(within: Self.timeout), "a repeating page can be sent to a day")
        tapInMenu(tomorrow)
        let thisDate = app.buttons["This date"].firstMatch
        XCTAssertTrue(thisDate.exists(within: 5), "a series asks before it moves")
        XCTAssertTrue(app.buttons["All dates"].exists)
        XCTAssertFalse(
            app.buttons["This and following dates"].exists, "the series' first date has nothing before it to keep")
        thisDate.tap()

        let moved = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "moved to tomorrow")).firstMatch
        XCTAssertTrue(moved.exists(within: 5), "the notice says one date moved")
        let standups = app.collectionViews.staticTexts.matching(identifier: "Standup")
        let twoRows = XCTNSPredicateExpectation(predicate: NSPredicate(format: "count == 2"), object: standups)
        XCTAssertEqual(
            XCTWaiter.wait(for: [twoRows], timeout: 5), .completed,
            "the moved date is a page of its own beside the series, which goes on")
    }

    // qa: IOS-103
    func testALaterDateSentBackToTomorrowWithThisAndFollowingSplitsTheSeries() {
        launch(with: ["Standup today every day at 9am"])
        showView("Upcoming")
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
        let following = app.buttons["This and following dates"].firstMatch
        XCTAssertTrue(following.exists(within: 5), "a date after the first can split the series there")
        XCTAssertTrue(app.buttons["This date"].exists)
        XCTAssertTrue(app.buttons["All dates"].exists)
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
        launch(with: ["Standup today every day at 9am"])
        showView("Upcoming")
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        holdForMenu(title)
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.exists(within: Self.timeout))
        tapInMenu(tomorrow)
        let allDates = app.buttons["All dates"].firstMatch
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

        let thisDate = app.buttons["This date"].firstMatch
        XCTAssertTrue(thisDate.exists(within: 5), "the question follows the sheet rather than being lost with it")
        thisDate.tap()
        let moved = app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "This date of “Standup” moved")).firstMatch
        XCTAssertTrue(moved.exists(within: 5), "and the one date moves")
    }

    private var whenItem: XCUIElement { app.buttons["When"].firstMatch }

    private var repeatItem: XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Repeat…'")).firstMatch
    }

    private func menuText(_ text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    private func assertMenu(names header: String, line: UInt = #line) {
        XCTAssertTrue(repeatItem.exists(within: 5), line: line)
        XCTAssertTrue(menuText(header).exists, "the menu names the date it acts on", line: line)
        XCTAssertFalse(app.buttons["Stop repeating"].exists, line: line)
        XCTAssertFalse(app.buttons["Delete this date"].exists, line: line)
    }

    private func openCalendar(daysAhead: Int) {
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].exists(within: Self.timeout))
        showCalendarDay(daysAhead)
    }

    private func holdTheBar() {
        let bar = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Water the plants, all day'")).firstMatch
        XCTAssertTrue(bar.exists(within: Self.timeout))
        holdForMenu(bar)
    }

    /// XCTest also finds the checkboxes of the screens behind this one.
    private func tapTheCheckboxOnScreen() {
        let checkboxes = app.buttons.matching(identifier: "Mark as done").allElementsBoundByIndex
        guard let checkbox = checkboxes.last(where: \.isHittable) else {
            XCTFail("a checkbox is on screen")
            return
        }
        checkbox.tap()
    }

    private func choose(_ answer: String) {
        let button = app.buttons[answer].firstMatch
        XCTAssertTrue(button.exists(within: 5), "a series asks which dates")
        button.tap()
    }

    private func shortDay(_ offset: Int) -> String {
        let date = Calendar.current.date(byAdding: .day, value: offset, to: Date()) ?? Date()
        return date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
    }

    private func day(_ offset: Int) -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        return Calendar.current.date(byAdding: .day, value: offset, to: Date()).map(formatter.string(from:)) ?? ""
    }

    private func pagesStarting(_ start: String, status: String = "not_started") -> String? {
        pageColumn(
            "(SELECT COUNT(*) FROM pages p WHERE p.title = pages.title AND p.status = '\(status)' AND p.scheduled_start = '\(start)')",
            titled: "Water the plants")
    }

    private var deletedDates: String? {
        pageColumn(
            "(SELECT group_concat(s.occurrence_date) FROM skip_set s JOIN pages p ON p.id = s.page_id WHERE p.title = pages.title)",
            titled: "Water the plants")
    }

    // qa: IOS-305
    func testARepeatThatCantBeReadSaysSoAndTriesAgain() {
        launch(with: ["Water the plants today every day"])
        openPage("Water the plants")
        XCTAssertTrue(app.buttons["Repeat: Every day"].exists(within: 5))
        alterWorkspace("ALTER TABLE page_recurrence_rules RENAME TO rules_away")

        app.buttons["Repeat: Every day"].firstMatch.tap()
        dismissTheFailure()
        XCTAssertTrue(app.staticTexts["Couldn’t load this repeat"].exists(within: 5), "the sheet stays and says so")
        XCTAssertFalse(app.buttons["Does not repeat"].exists, "and doesn't offer a rule over one it can't see")

        alterWorkspace("ALTER TABLE rules_away RENAME TO page_recurrence_rules")
        app.buttons["Try again"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Every weekday"].exists(within: 5), "the rules are back once it can be read")
    }

    // qa: IOS-306
    func testRepeatOnAPageWithNoDateSaysWhatItNeedsFirst() {
        launch(with: ["Order the paint"])
        showView("Inbox")
        openPage("Order the paint")

        app.buttons["Repeat: Does not repeat"].firstMatch.tap()

        let reason = app.staticTexts["Give the page a date first. A repeat needs somewhere to start."].firstMatch
        XCTAssertTrue(reason.exists(within: 5), "the reason is on screen without scrolling")
        XCTAssertTrue(reason.isHittable)
        XCTAssertFalse(app.buttons["Every day"].firstMatch.isEnabled)
    }

    private func openRepeat(_ title: String) {
        holdForMenu(app.collectionViews.staticTexts[title].firstMatch)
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
