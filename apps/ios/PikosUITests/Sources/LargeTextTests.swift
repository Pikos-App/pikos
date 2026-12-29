import XCTest

/// Layouts at the largest accessibility text size.
final class LargeTextTests: PikosUITestCase {
    // qa: IOS-152
    func testAtTheLargestTextTheCheckboxGrowsAndStaysOnTheTitlesFirstLine() {
        launch(with: ["Errand"])
        showView("Inbox")
        assertRowExists("Errand")
        let defaultWidth = app.buttons["Mark as done"].firstMatch.frame.width

        relaunchAtTheLargestText()
        showView("Inbox")
        assertRowExists("Errand")
        let title = app.staticTexts["Errand"].firstMatch
        let checkbox = app.buttons["Mark as done"].firstMatch
        XCTAssertGreaterThan(checkbox.frame.width, defaultWidth * 1.3, "the box grows with the title")
        XCTAssertEqual(checkbox.frame.midY, title.frame.midY, accuracy: 4, "beside its line")
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "Mark as done").count, 1)

        let row = row(titled: "Errand")
        let checkboxCentre = CGPoint(x: checkbox.frame.midX - row.frame.minX, y: checkbox.frame.midY - row.frame.minY)
        app.buttons["Select"].firstMatch.tap()
        let circle = app.images["circle"].firstMatch
        XCTAssertTrue(circle.exists(within: Self.timeout))
        XCTAssertEqual(circle.frame.midX - row.frame.minX, checkboxCentre.x, accuracy: 1, "select mode's circle takes its place")
        XCTAssertEqual(circle.frame.midY - row.frame.minY, checkboxCentre.y, accuracy: 1)
    }

    // qa: IOS-153
    func testAtTheLargestTextHoldingAButtonOnTheBarShowsItLarge() {
        relaunchAtTheLargestText()
        let search = app.buttons["Search"].firstMatch
        XCTAssertTrue(search.exists(within: Self.timeout))
        let enlarged = app.staticTexts["Search"].firstMatch
        XCTAssertFalse(enlarged.exists)

        let centre = CGPoint(x: search.frame.midX, y: search.frame.midY)
        TouchPath(stops: [.init(point: centre, hold: 4)]).perform(whileDown: {
            XCTAssertTrue(enlarged.exists(within: 3), "the held button's name shows in the middle of the screen")
        })
    }

    // qa: IOS-154
    func testAtTheLargestTextASearchResultsDateSitsUnderATwoLineTitle() {
        let title = "Return the library book"
        launch(with: ["\(title) tomorrow"], arguments: Self.largestText)

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("library")
        let result = app.buttons[title].firstMatch
        XCTAssertTrue(result.exists(within: Self.timeout))
        let shownTitle = result.staticTexts[title].firstMatch
        let date = result.staticTexts["Tomorrow"].firstMatch

        XCTAssertGreaterThanOrEqual(date.frame.minY, shownTitle.frame.maxY, "the date is under the title")
        XCTAssertGreaterThan(shownTitle.frame.height, date.frame.height * 1.8, "and the title takes two lines")
    }

    // qa: IOS-200
    func testAtTheLargestTextARowsDateSitsUnderItsTitle() {
        launch(with: ["Errand tomorrow"], arguments: Self.largestText)
        showView("Inbox")
        assertRowExists("Errand")
        let title = app.staticTexts["Errand"].firstMatch
        let date = app.buttons["When: Tomorrow"].firstMatch
        XCTAssertTrue(date.exists(within: Self.timeout))

        XCTAssertGreaterThan(date.frame.midY, title.frame.maxY, "the date is under the title")
        let touchRoom: CGFloat = 6
        XCTAssertEqual(date.frame.minX + touchRoom, title.frame.minX, accuracy: 1, "and its words start where it does")
    }

    // qa: IOS-201
    func testAtTheLargestTextAnOpenPagesDetailsFoldUntilMore() {
        launch(with: ["Errand tomorrow"], arguments: Self.largestText)
        showView("Inbox")
        openPage("Errand")
        let more = app.buttons["More"].firstMatch
        XCTAssertTrue(more.exists(within: Self.timeout))
        XCTAssertTrue(app.buttons.matching(identifier: "Mark as done").allElementsBoundByIndex.contains(where: \.isHittable))
        XCTAssertFalse(app.buttons["Folder: Inbox"].exists, "only done or open shows at first")

        more.tap()

        let screen = app.windows.firstMatch.frame
        for label in ["Folder: Inbox", "When: Tomorrow", "Add time", "Repeat: Does not repeat"] {
            let chip = app.buttons[label].firstMatch
            XCTAssertTrue(chip.exists(within: 5), label)
            XCTAssertGreaterThanOrEqual(chip.frame.minX, screen.minX, label)
            XCTAssertLessThanOrEqual(chip.frame.maxX, screen.maxX, label)
        }
        XCTAssertFalse(more.exists)
        XCTAssertGreaterThanOrEqual(
            textInput("Title").frame.minY, app.navigationBars.firstMatch.frame.maxY - 1, "the title stays clear of the bar")

        app.buttons["Folder: Inbox"].firstMatch.swipeUp()
        let tags = app.buttons["Tags: No tags"].firstMatch
        wait(until: { tags.isHittable })
        tags.tap()
        XCTAssertTrue(app.navigationBars["Tags"].exists(within: 5), "and the last chip can be reached and opened")
    }

    // qa: IOS-213
    func testAtTheLargestTextTheFormattingBarFitsAndAHeldButtonShowsLarge() {
        launch(with: ["Trip notes today"], arguments: Self.largestText)
        showView("Inbox")
        openPage("Trip notes")
        tapIntoBody()
        XCTAssertTrue(app.buttons["Hide keyboard"].firstMatch.exists(within: Self.timeout))

        let labels = [
            "Bold", "Italic", "Bullet list", "Task list", "Link", "Insert photo", "More formatting", "Hide keyboard",
        ]
        var previousEdge = app.windows.firstMatch.frame.minX
        for label in labels {
            let frame = app.buttons[label].firstMatch.frame
            XCTAssertGreaterThanOrEqual(frame.minX, previousEdge - 0.5, "\(label) is clear of what's before it")
            XCTAssertLessThanOrEqual(frame.width, 48, "\(label)'s icon stays in its space")
            previousEdge = frame.maxX
        }
        XCTAssertLessThanOrEqual(previousEdge, app.windows.firstMatch.frame.maxX, "the last button is whole")

        let bold = app.buttons["Bold"].firstMatch.frame
        let enlarged = app.staticTexts["Bold"].firstMatch
        XCTAssertFalse(enlarged.exists)
        TouchPath(stops: [.init(point: CGPoint(x: bold.midX, y: bold.midY), hold: 4)]).perform(whileDown: {
            XCTAssertTrue(enlarged.exists(within: 3), "the held button's name shows in the middle of the screen")
        })
    }

    // qa: IOS-214
    func testAtTheLargestTextARowWithADayAndATimeStaysOnScreen() {
        launch(with: ["Errand tomorrow 9am"], arguments: Self.largestText)
        showView("Inbox")
        assertRowExists("Errand")

        let screen = app.windows.firstMatch.frame
        let checkbox = app.buttons["Mark as done"].firstMatch
        let date = app.buttons["When: Tomorrow 9:00am"].firstMatch
        XCTAssertTrue(date.exists(within: Self.timeout))
        XCTAssertGreaterThanOrEqual(checkbox.frame.minX, screen.minX, "the checkbox is whole")
        XCTAssertLessThanOrEqual(date.frame.maxX, screen.maxX, "and so is the time")
    }

    // qa: IOS-215
    func testAtTheLargestTextATrashedPagesFolderDayAndRestoreEachGetALine() {
        launch(inFolders: ["Projects": ["Errand"]], arguments: Self.largestText)
        showView("Projects")
        assertRowExists("Errand")
        row(titled: "Errand").swipeLeft()
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.exists(within: 5))
        delete.tap()

        app.buttons["Switch view"].firstMatch.tap()
        let trash = app.buttons["Trash"].firstMatch
        XCTAssertTrue(trash.exists(within: Self.timeout))
        trash.tap()
        let errand = app.cells.containing(.staticText, identifier: "Errand").firstMatch
        XCTAssertTrue(errand.exists(within: Self.timeout))

        let lines = [
            errand.staticTexts["Errand"], errand.staticTexts["Projects"], errand.staticTexts["Deleted today"],
            errand.buttons["Restore"],
        ].map(\.firstMatch)
        for (line, next) in zip(lines, lines.dropFirst()) {
            XCTAssertGreaterThanOrEqual(next.frame.minY, line.frame.maxY, "\(next.label) is under \(line.label)")
            XCTAssertEqual(next.frame.minX, line.frame.minX, accuracy: 4, "and starts where it does")
        }
    }

    // qa: IOS-155
    func testAtTheLargestTextTheSwitcherGivesAFolderNameTwoLines() {
        addFolder("Home garden")
        wait(until: { self.app.buttons["Switch view"].firstMatch.value as? String == "Home garden" })
        relaunchAtTheLargestText()

        app.buttons["Switch view"].firstMatch.tap()
        let folder = app.buttons["Home garden"].firstMatch
        XCTAssertTrue(folder.exists(within: Self.timeout))
        let oneLineRow = app.buttons["Inbox"].firstMatch.frame.height
        XCTAssertGreaterThan(folder.frame.height, oneLineRow * 1.5, "the name runs to a second line")

        let trash = app.buttons["Trash"].firstMatch
        XCTAssertGreaterThanOrEqual(
            app.buttons["Settings"].firstMatch.frame.minY, trash.frame.maxY, "Trash and Settings each get a line")
    }

    // qa: IOS-294
    func testAtTheLargestTextALongNameTakesMoreLinesAndUpcomingStaysOnOne() {
        launch(
            with: ["Errand today", "Ask the contractor whether the kitchen can wait today", "Gym tomorrow"],
            arguments: Self.largestText)
        let long = app.staticTexts["Ask the contractor whether the kitchen can wait"].firstMatch
        XCTAssertTrue(long.exists(within: Self.timeout))
        let oneLine = app.staticTexts["Errand"].firstMatch.frame.height
        XCTAssertGreaterThan(long.frame.height, oneLine * 2.5, "the title runs past two lines")

        app.buttons["Switch view"].firstMatch.tap()
        let upcoming = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Upcoming, '")).firstMatch
        XCTAssertTrue(upcoming.exists(within: Self.timeout))
        let today = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Today, '")).firstMatch
        XCTAssertEqual(upcoming.frame.height, today.frame.height, accuracy: 2, "Upcoming isn't split over two lines")
    }

    // qa: IOS-156
    func testAtTheLargestTextAPagesWritingGrows() {
        launch(with: ["Trip notes today // Pack"])
        func openedBody() -> XCUIElement {
            openPage("Trip notes")
            let body = app.webViews.firstMatch.staticTexts["Pack"].firstMatch
            XCTAssertTrue(body.exists(within: Self.timeout))
            return body
        }
        let defaultHeight = openedBody().frame.height
        app.navigationBars.buttons.firstMatch.tap()

        relaunchAtTheLargestText()
        let body = openedBody()
        wait(until: { body.frame.height > defaultHeight * 2 })
    }

    // qa: IOS-157
    func testAtTheLargestTextAnEmptyListScrollsToItsExample() {
        launch(arguments: Self.largestText + Self.inboxNeverUsed)
        showView("Inbox")
        let example = app.buttons["Try “Ideas for the garden #home”"].firstMatch
        XCTAssertTrue(example.exists(within: Self.timeout))
        let bar = app.buttons["New page"].firstMatch
        XCTAssertGreaterThan(example.frame.maxY, bar.frame.minY, "the example starts out past the bar")

        app.staticTexts["Nothing here yet"].firstMatch.swipeUp()
        wait(until: { example.frame.maxY <= bar.frame.minY })
        example.tap()

        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        XCTAssertEqual(input.value as? String, "Ideas for the garden #home")
    }

    // qa: IOS-244:2
    func testAtTheLargestTextAFirstLaunchScrollsToAddAPageAndConnectACalendar() {
        launch(arguments: Self.largestText)
        let question = app.staticTexts["What’s coming up this week?"].firstMatch
        XCTAssertTrue(question.exists(within: Self.timeout))
        let bar = app.buttons["New page"].firstMatch

        let connect = app.buttons["Connect a calendar"].firstMatch
        for _ in 0..<4 where connect.frame.maxY > bar.frame.minY { question.swipeUp() }
        XCTAssertLessThanOrEqual(connect.frame.maxY, bar.frame.minY, "the foot of the screen clears the bar")

        app.buttons["Add a page"].firstMatch.tap()
        XCTAssertTrue(textInput("What needs doing?").exists(within: Self.timeout))
    }

    // qa: IOS-196
    func testAtTheLargestTextQuickAddsPlaceholderWrapsOntoMoreLines() {
        relaunchAtTheLargestText()
        app.buttons["New page"].firstMatch.tap()
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        let emptyHeight = line.frame.height

        line.typeText("a")
        wait(until: { emptyHeight > line.frame.height * 1.5 })
    }

    // qa: IOS-216
    func testAtTheLargestTextALongSentenceInQuickAddStaysUnderItsTitle() {
        relaunchAtTheLargestText()
        app.buttons["New page"].firstMatch.tap()
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        let bar = app.navigationBars["New page"].firstMatch

        for words in ["Return the library book and the two films", " before the weekend trip to the coast"] {
            line.typeText(words)

            let chips = app.buttons["Folder: Inbox"].firstMatch
            XCTAssertGreaterThanOrEqual(line.frame.minY, bar.frame.maxY, "the first line is clear of Cancel and Add")
            XCTAssertLessThanOrEqual(line.frame.maxY, chips.frame.minY, "and the last of the chips")
        }
    }

    // qa: IOS-159
    func testAtTheLargestTextQuickAddsChipsStayOnScreenAroundTheirText() {
        let folder = "Home garden and greenhouse"
        addFolder(folder)
        wait(until: { self.app.buttons["Switch view"].firstMatch.value as? String == folder })
        relaunchAtTheLargestText()
        showView(folder)

        app.buttons["New page"].firstMatch.tap()
        let chips = ["Folder: \(folder)", "When: No date", "Priority: No priority", "Tags: No tags"]
            .map { app.buttons[$0].firstMatch }
        XCTAssertTrue(chips[0].exists(within: Self.timeout))
        let screen = app.windows.firstMatch.frame
        let lineHeight = UIFont.preferredFont(
            forTextStyle: .subheadline,
            compatibleWith: UITraitCollection(preferredContentSizeCategory: .accessibilityExtraExtraExtraLarge)
        ).lineHeight
        let shortestWholeLine = lineHeight * Self.insetSheetScale
        for chip in chips {
            XCTAssertGreaterThanOrEqual(chip.frame.minX, screen.minX, chip.label)
            XCTAssertLessThanOrEqual(chip.frame.maxX, screen.maxX, chip.label)
            XCTAssertGreaterThanOrEqual(chip.frame.height, shortestWholeLine, chip.label)
        }
        XCTAssertGreaterThanOrEqual(
            textInput("What needs doing?").frame.maxY, app.buttons["Cancel"].firstMatch.frame.maxY + lineHeight * 0.8,
            "the title's line is clear of the sheet's buttons")

        chips[0].swipeUp()
        let tags = chips[3]
        wait(until: { tags.frame.maxY <= self.app.keyboards.firstMatch.frame.minY })
        XCTAssertTrue(tags.isHittable, "the last chip scrolls clear of the keyboard")
    }

    // qa: IOS-189
    func testAtTheLargestTextQuickAddsDateTimeAndRepeatStayInsideTheScreen() {
        relaunchAtTheLargestText()
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        input.tap()
        input.typeText("Gym today 3pm for 45m every 2 weeks")

        let screen = app.windows.firstMatch.frame
        let chips = ["When: Today", "Time: 3–3:45pm", "Repeat: Every 2 weeks"].map { app.buttons[$0].firstMatch }
        for chip in chips {
            XCTAssertTrue(chip.exists(within: 5), chip.label)
            XCTAssertGreaterThanOrEqual(chip.frame.minX, screen.minX, chip.label)
            XCTAssertLessThanOrEqual(chip.frame.maxX, screen.maxX, chip.label)
        }

        app.buttons["When: Today"].firstMatch.swipeUp()
        let repeats = chips[2]
        wait(until: { repeats.isHittable })
        repeats.tap()
        XCTAssertTrue(app.buttons["Every day"].exists(within: 5), "and the repeat can be reached and opened")
    }

    // qa: IOS-219
    func testAtTheLargestTextAFoldersNameWrapsWhereItIsRenamed() {
        launch(inFolders: ["Personal": ["Errand"], "Winter reading list": ["Essay"]], arguments: Self.largestText)
        app.buttons["Switch view"].firstMatch.tap()
        let edit = app.buttons["Edit"].firstMatch
        XCTAssertTrue(edit.exists(within: Self.timeout))
        edit.tap()

        let short = textInput("Personal")
        XCTAssertTrue(short.exists(within: Self.timeout))
        XCTAssertLessThanOrEqual(
            short.frame.maxY, app.buttons["More for Personal"].firstMatch.frame.minY, "the name has the row's width")
        let long = textInput("Winter reading list")
        XCTAssertGreaterThan(long.frame.height, short.frame.height * 1.5, "a longer name runs to a second line")

        let typed = String(repeating: XCUIKeyboardKey.delete.rawValue, count: "Personal".count) + "Home\n"
        short.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        short.typeText(typed)
        XCTAssertTrue(textInput("Home").exists(within: 5), "Return still saves the name")
        XCTAssertEqual(textInput("Home").value as? String, "Home")
    }

    // qa: IOS-220
    func testAtTheLargestTextTheDateAndTimeSheetsAreReadWhole() {
        launch(with: ["Errand tomorrow"], arguments: Self.largestText)
        showView("Inbox")
        app.buttons["When: Tomorrow"].firstMatch.tap()
        let pickADate = app.buttons["Pick a date…"].firstMatch
        XCTAssertTrue(pickADate.exists(within: 5))
        pickADate.tap()
        let weekend = app.buttons["This weekend"].firstMatch
        XCTAssertTrue(weekend.exists(within: 5))
        let today = app.scrollViews.containing(.button, identifier: "This weekend").buttons["Today"].firstMatch
        let oneLine = today.frame.height
        XCTAssertGreaterThan(weekend.frame.height, oneLine * 1.5, "This weekend runs to a second line")
        assertPromptWraps(in: textInput("Type a date"), above: today)
        app.navigationBars["When"].buttons["Done"].firstMatch.tap()

        openPage("Errand")
        app.buttons["More"].firstMatch.tap()
        app.buttons["Add time"].firstMatch.tap()
        let time = textInput("Type a time")
        XCTAssertTrue(time.exists(within: 5))
        XCTAssertLessThanOrEqual(
            time.frame.maxY, app.buttons["All day"].firstMatch.frame.minY, "All day is under the typed line")
        assertPromptWraps(in: time, above: app.buttons["All day"].firstMatch)
        time.tap()
        time.typeText("9am\n")
        XCTAssertTrue(time.isGone(within: 5), "Return still closes the sheet")
        wait(until: { self.scheduledStart(titled: "Errand")?.hasSuffix("T09:00:00") == true })
    }

    // qa: IOS-221
    func testAtTheLargestTextASettingsValueIsReadWhole() {
        launch(inFolders: ["Winter reading list": ["Essay"]], arguments: Self.largestText)
        app.buttons["Switch view"].firstMatch.tap()
        let settings = app.buttons["Settings"].firstMatch
        XCTAssertTrue(settings.exists(within: Self.timeout))
        settings.tap()
        let reminders = app.collectionViews.buttons["Reminders"].firstMatch
        XCTAssertTrue(reminders.exists(within: Self.timeout))
        reminders.tap()

        let reminder = app.buttons["Default reminder, 10 minutes before"].firstMatch
        XCTAssertTrue(reminder.exists(within: 5))
        let oneLine = app.switches["Remind me"].firstMatch.frame.height
        XCTAssertGreaterThan(reminder.frame.height, oneLine * 2.9, "the name and the value get two lines each")
        reminder.tap()
        app.buttons["5 minutes before"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Default reminder, 5 minutes before"].exists(within: 5))
    }

    // qa: IOS-126
    func testAtTheLargestTextUndoSitsUnderTheWholeNotice() {
        let title = "Return the library book and the two films"
        launch(with: [title], arguments: Self.largestText)
        deleteFromTheInbox(title)

        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.exists(within: 5))
        let message = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ AND label != %@", title, title)).firstMatch
        XCTAssertTrue(message.exists)
        XCTAssertGreaterThanOrEqual(undo.frame.minY, message.frame.maxY, "Undo is under the message")
        // Undo's frame is its touch target, half as tall again as its words.
        XCTAssertGreaterThan(message.frame.height, undo.frame.height * 2, "which runs past two lines")
        XCTAssertTrue(undo.isHittable)
    }

    func testAtTheLargestTextTheNotSyncingBannerSaysWhySyncStopped() {
        app.launchEnvironment["PIKOS_SYNC_STOPPED"] = "account"
        relaunchAtTheLargestText()
        let join = app.buttons["Sync with this account"].firstMatch
        XCTAssertTrue(join.exists(within: Self.timeout))
        let why = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'different iCloud account'")).firstMatch
        attachScreen("The reason and its action")

        XCTAssertGreaterThan(why.frame.height, 350, "the reason runs to every line it needs")
        for _ in 0..<4 where !join.isHittable { why.swipeUp() }
        XCTAssertTrue(join.isHittable, "and its action is reached")

        app.launchEnvironment["PIKOS_SYNC_STOPPED"] = "storage"
        relaunchAtTheLargestText()
        let hide = app.buttons["Hide until Pikos opens again"].firstMatch
        XCTAssertTrue(hide.exists(within: Self.timeout))
        attachScreen("The longest reason")
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.isHittable, "the longest reason leaves the header on screen")
        hide.tap()
        XCTAssertTrue(hide.isGone(within: Self.timeout), "and can still be hidden")
    }

    private func attachScreen(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// The prompt is hidden from accessibility, so what its second line pushes down stands in for it.
    private func assertPromptWraps(
        in field: XCUIElement, above next: XCUIElement, file: StaticString = #filePath, line: UInt = #line
    ) {
        XCTAssertGreaterThan(
            next.frame.minY - field.frame.midY, field.frame.height * 1.1, "the prompt runs to a second line",
            file: file, line: line)
    }

    /// iOS draws a sheet short of full height inset from the screen's edges by shrinking it, to 96% on
    /// a 402-point screen, and the frames a test reads are the shrunken ones.
    private static let insetSheetScale = 0.95

    private func relaunchAtTheLargestText() {
        app.terminate()
        app.launchArguments += Self.largestText
        app.launch()
    }

    // qa: IOS-309
    func testAtTheLargestTextWhatQuickAddReadLeavesTheLineInSight() {
        launch(arguments: Self.largestText)
        app.buttons["New page"].firstMatch.tap()
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        line.typeText("Pay rent tomorrow 9am remind 10m // joint account")

        let read = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'Understood as'")).firstMatch
        XCTAssertTrue(read.exists(within: 5))
        let subtitle = textInput("Subtitle")
        XCTAssertGreaterThanOrEqual(line.frame.minY, app.navigationBars["New page"].frame.maxY - 1, "under the title")
        XCTAssertLessThanOrEqual(line.frame.maxY, subtitle.frame.minY, "with nothing over it")
        XCTAssertGreaterThan(read.frame.minY, subtitle.frame.maxY, "what was read is among the details")
    }

    // qa: IOS-310
    func testAtTheLargestTextTheTimeSheetsPromptStaysInItsField() {
        launch(with: ["Call mom today 3pm-4pm"], arguments: Self.largestText)
        openPage("Call mom")
        app.buttons["More"].firstMatch.tap()
        let time = app.buttons["Time: 3–4pm"].firstMatch
        XCTAssertTrue(time.exists(within: 5))
        wait(until: { time.isHittable })
        time.tap()

        let field = app.textFields["Type a time"].firstMatch
        XCTAssertTrue(field.exists(within: 5))
        let allDay = app.buttons["All day"].firstMatch
        let titleBottom = app.navigationBars["Today"].frame.maxY
        let lineHeight = allDay.frame.height
        XCTAssertGreaterThan(allDay.frame.minY - titleBottom, lineHeight * 1.8, "the prompt has room for its two lines")
    }

    // qa: IOS-258
    func testAtTheLargestTextTheFindBarFitsUnderThePage() {
        launch(with: ["Trip notes today // Bring the coupon"], arguments: Self.largestText)
        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("coupon")
        let result = app.buttons["Trip notes"].firstMatch
        XCTAssertTrue(result.exists(within: Self.timeout))
        result.tap()

        let found = app.descendants(matching: .any)["Found “coupon”"].firstMatch
        XCTAssertTrue(found.exists(within: Self.timeout))
        let screen = app.windows.firstMatch.frame
        XCTAssertTrue(screen.contains(found.frame), "the words and their count are whole")
        for label in ["Previous match", "Next match", "Close find"] {
            let button = app.buttons[label].firstMatch
            XCTAssertTrue(screen.contains(button.frame), label)
            XCTAssertGreaterThanOrEqual(button.frame.minY, found.frame.maxY - 1, "\(label) is clear of the words")
        }
    }
}
