import XCTest

/// The flows that must work, mirroring the desktop's `@tier1` Playwright set.
///
/// Chosen so that a failure here means the app is unusable rather than imperfect: it launched, a
/// page can be made, ticked, found, opened and scheduled. Anything narrower is a question the Rust
/// tests or `PikosSupport` answer in milliseconds.
final class TierOneTests: PikosUITestCase {
    // qa: IOS-01
    func testTheAppLaunchesOnTodayWithTheBar() {
        let switcher = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(switcher.waitForExistence(timeout: Self.timeout), "the app should open on the list")
        XCTAssertEqual(switcher.value as? String, "Today", "and on Today")
        XCTAssertTrue(app.buttons["New page"].firstMatch.exists, "with a way to add a page")
        XCTAssertTrue(app.buttons["Calendar"].firstMatch.exists, "and the way to the calendar")
    }

    // qa: IOS-170
    func testListAndCalendarAreOneGroupWithSearchAndCaptureOutsideIt() {
        let tabs = app.otherElements["Pane tabs"].firstMatch
        XCTAssertTrue(tabs.waitForExistence(timeout: Self.timeout), "the pair is a group of its own")
        XCTAssertEqual(Set(tabs.buttons.allElementsBoundByIndex.map(\.label)), ["List", "Calendar"])
        let list = tabs.buttons["List"].firstMatch
        let calendar = tabs.buttons["Calendar"].firstMatch
        XCTAssertTrue(list.isSelected)

        calendar.tap()
        wait(until: { calendar.isSelected && !list.isSelected })
    }

    // qa: IOS-100
    func testANewWorkspacesWelcomePageIsDatedAsTheMacsIs() {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        let today = formatter.string(from: Date())
        let tomorrow = formatter.string(from: Calendar.current.date(byAdding: .day, value: 1, to: Date())!)

        XCTAssertTrue(app.buttons["Switch view"].firstMatch.waitForExistence(timeout: Self.timeout))
        let welcome = scheduledStart(titled: "Welcome to Pikos")
        XCTAssertNotNil(welcome, "the welcome page has a time")
        XCTAssertEqual(scheduledStart(titled: "How it works"), "\(tomorrow)T09:00:00", "How it works is at 9am tomorrow")
        XCTAssertNil(scheduledStart(titled: "Gestures & tips"), "and the tips stay undated")

        let isWelcomeToday = welcome?.hasPrefix(today) == true
        if isWelcomeToday {
            assertRowExists("Welcome to Pikos", "Today shows the welcome page")
        } else {
            XCTAssertEqual(welcome, "\(tomorrow)T09:00:00", "late in the evening it waits for 9am tomorrow")
        }

        let neverReminds = "(SELECT group_concat(minutes_before) FROM page_reminders r WHERE r.page_id = pages.id)"
        XCTAssertEqual(pageColumn(neverReminds, titled: "Welcome to Pikos"), "-1", "the dated pages never remind")
        XCTAssertEqual(pageColumn(neverReminds, titled: "How it works"), "-1")
        let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Allow"]
        XCTAssertFalse(allow.waitForExistence(timeout: 3), "so a first launch asks nothing")
    }

    // qa: IOS-22
    func testSelectIsOfferedOnlyWhenThereIsAPageToSelect() {
        showView("Inbox")
        XCTAssertTrue(app.staticTexts["Nothing here yet"].waitForExistence(timeout: Self.timeout))
        XCTAssertFalse(app.buttons["Select"].exists, "an empty Inbox has nothing to select")

        quickAdd("Buy milk")
        assertRowExists("Buy milk")
        XCTAssertTrue(app.buttons["Select"].waitForExistence(timeout: 5), "a page to select brings it back")
    }

    // qa: IOS-79
    /// At a larger text size, where the system's own select circle took a wider gutter than the checkbox.
    func testSelectingPutsTheSelectionCircleInTheCheckboxsPlace() {
        app.terminate()
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryXXXL"]
        app.launch()
        showView("Inbox")
        quickAdd("Alpha errand")
        assertRowExists("Alpha errand")
        let row = row(titled: "Alpha errand")
        let title = app.staticTexts["Alpha errand"].firstMatch
        let checkbox = app.buttons["Mark as done"].firstMatch
        // Within the row: the header changes height in select mode, which moves the whole list.
        let checkboxCentre = CGPoint(x: checkbox.frame.midX - row.frame.minX, y: checkbox.frame.midY - row.frame.minY)

        app.buttons["Select"].firstMatch.tap()
        let circle = app.images["circle"].firstMatch
        XCTAssertTrue(circle.waitForExistence(timeout: Self.timeout), "select mode draws the row's own circle")
        XCTAssertEqual(circle.frame.midX - row.frame.minX, checkboxCentre.x, accuracy: 1, "where the checkbox was")
        XCTAssertEqual(circle.frame.midY - row.frame.minY, checkboxCentre.y, accuracy: 1)

        circle.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.staticTexts["1 selected"].waitForExistence(timeout: 5), "the checkbox's place selects the page")
        XCTAssertTrue(title.isSelected, "and the row says so")

        title.tap()
        XCTAssertTrue(app.staticTexts["Select pages"].waitForExistence(timeout: 5), "a tap on the row takes it back")
    }

    // qa: IOS-152
    func testAtTheLargestTextTheCheckboxGrowsAndStaysOnTheTitlesFirstLine() {
        showView("Inbox")
        quickAdd("Errand")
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
        XCTAssertTrue(circle.waitForExistence(timeout: Self.timeout))
        XCTAssertEqual(circle.frame.midX - row.frame.minX, checkboxCentre.x, accuracy: 1, "select mode's circle takes its place")
        XCTAssertEqual(circle.frame.midY - row.frame.minY, checkboxCentre.y, accuracy: 1)
    }

    // qa: IOS-153
    func testAtTheLargestTextHoldingAButtonOnTheBarShowsItLarge() {
        relaunchAtTheLargestText()
        let search = app.buttons["Search"].firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: Self.timeout))
        let enlarged = app.staticTexts["Search"].firstMatch
        XCTAssertFalse(enlarged.exists)

        let centre = CGPoint(x: search.frame.midX, y: search.frame.midY)
        TouchPath(stops: [.init(point: centre, hold: 4)]).perform(whileDown: {
            XCTAssertTrue(enlarged.waitForExistence(timeout: 3), "the held button's name shows in the middle of the screen")
        })
    }

    // qa: IOS-154
    func testAtTheLargestTextASearchResultsDateSitsUnderATwoLineTitle() {
        let title = "Return the library book"
        quickAdd("\(title) tomorrow")
        relaunchAtTheLargestText()

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: Self.timeout))
        field.typeText("library")
        let result = app.buttons[title].firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: Self.timeout))
        let shownTitle = result.staticTexts[title].firstMatch
        let date = result.staticTexts["Tomorrow"].firstMatch

        XCTAssertGreaterThanOrEqual(date.frame.minY, shownTitle.frame.maxY, "the date is under the title")
        XCTAssertGreaterThan(shownTitle.frame.height, date.frame.height * 1.8, "and the title takes two lines")
    }

    // qa: IOS-155
    func testAtTheLargestTextTheSwitcherGivesAFolderNameTwoLines() {
        addFolder("Home garden")
        wait(until: { self.app.buttons["Switch view"].firstMatch.value as? String == "Home garden" })
        relaunchAtTheLargestText()

        app.buttons["Switch view"].firstMatch.tap()
        let folder = app.buttons["Home garden"].firstMatch
        XCTAssertTrue(folder.waitForExistence(timeout: Self.timeout))
        let oneLineRow = app.buttons["Inbox"].firstMatch.frame.height
        XCTAssertGreaterThan(folder.frame.height, oneLineRow * 1.5, "the name runs to a second line")

        let trash = app.buttons["Trash"].firstMatch
        XCTAssertGreaterThanOrEqual(
            app.buttons["Settings"].firstMatch.frame.minY, trash.frame.maxY, "Trash and Settings each get a line")
    }

    // qa: IOS-156
    func testAtTheLargestTextAPagesWritingGrows() {
        quickAdd("Trip notes today // Pack")
        func openedBody() -> XCUIElement {
            assertRowExists("Trip notes")
            app.staticTexts["Trip notes"].firstMatch.tap()
            let body = app.webViews.firstMatch.staticTexts["Pack"].firstMatch
            XCTAssertTrue(body.waitForExistence(timeout: Self.timeout))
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
        relaunchAtTheLargestText()
        showView("Inbox")
        let example = app.buttons["Try “Ideas for the garden #home”"].firstMatch
        XCTAssertTrue(example.waitForExistence(timeout: Self.timeout))
        let bar = app.buttons["New page"].firstMatch
        XCTAssertGreaterThan(example.frame.maxY, bar.frame.minY, "the example starts out past the bar")

        app.staticTexts["Nothing here yet"].firstMatch.swipeUp()
        wait(until: { example.frame.maxY <= bar.frame.minY })
        example.tap()

        let input = textInput("What needs doing?")
        XCTAssertTrue(input.waitForExistence(timeout: Self.timeout))
        XCTAssertEqual(input.value as? String, "Ideas for the garden #home")
    }

    // qa: IOS-158
    func testPullingAnEmptyListDownShowsWhatArrivedFromElsewhere() {
        showView("Inbox")
        quickAdd("Trip notes")
        assertRowExists("Trip notes")
        alterWorkspace(
            "UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Trip notes'")
        pullDown(on: row(titled: "Trip notes"))
        let empty = app.staticTexts["Nothing here yet"].firstMatch
        XCTAssertTrue(empty.waitForExistence(timeout: Self.timeout))

        alterWorkspace("UPDATE pages SET deleted_at = NULL WHERE title = 'Trip notes'")
        pullDown(on: empty)
        assertRowExists("Trip notes", "the pull reads the list again")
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
        XCTAssertTrue(chips[0].waitForExistence(timeout: Self.timeout))
        let screen = app.windows.firstMatch.frame
        let lineHeight = UIFont.preferredFont(
            forTextStyle: .subheadline,
            compatibleWith: UITraitCollection(preferredContentSizeCategory: .accessibilityExtraExtraExtraLarge)
        ).lineHeight
        for chip in chips {
            XCTAssertGreaterThanOrEqual(chip.frame.minX, screen.minX, chip.label)
            XCTAssertLessThanOrEqual(chip.frame.maxX, screen.maxX, chip.label)
            XCTAssertGreaterThanOrEqual(chip.frame.height, lineHeight.rounded(.down), chip.label)
        }
        XCTAssertGreaterThanOrEqual(
            textInput("What needs doing?").frame.maxY, app.buttons["Cancel"].firstMatch.frame.maxY + lineHeight * 0.8,
            "the title's line is clear of the sheet's buttons")

        chips[0].swipeUp()
        let tags = chips[3]
        wait(until: { tags.frame.maxY <= self.app.keyboards.firstMatch.frame.minY })
        XCTAssertTrue(tags.isHittable, "the last chip scrolls clear of the keyboard")
    }

    private func pullDown(on element: XCUIElement) {
        let from = element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 400)))
    }

    private func relaunchAtTheLargestText() {
        app.terminate()
        app.launchArguments += [
            "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
        ]
        app.launch()
    }

    // qa: IOS-88
    func testTheSelectBarNamesItsVerbsAndSetsPriorityFromMore() {
        showView("Inbox")
        for title in ["Alpha errand", "Beta errand"] {
            quickAdd(title)
            assertRowExists(title)
        }
        app.buttons["Select"].firstMatch.tap()
        for title in ["Alpha errand", "Beta errand"] {
            app.staticTexts[title].firstMatch.tap()
        }
        XCTAssertTrue(app.staticTexts["2 selected"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Move to folder"].exists, "Move reads as the hold menu's Move to folder")
        XCTAssertTrue(app.buttons["Delete 2 pages"].exists, "and Delete says how many pages")

        app.buttons["More"].firstMatch.tap()
        let priority = app.buttons["Priority"].firstMatch
        XCTAssertTrue(priority.waitForExistence(timeout: 5), "More holds Priority")
        priority.tap()
        let high = app.buttons["High"].firstMatch
        XCTAssertTrue(high.waitForExistence(timeout: 5))
        high.tap()

        let settled = expectation(
            for: NSPredicate { _, _ in
                self.storedPriority(titled: "Alpha errand") == "2" && self.storedPriority(titled: "Beta errand") == "2"
            }, evaluatedWith: nil)
        wait(for: [settled], timeout: 5)
    }

    // qa: IOS-124
    func testSelectModesNoticesSayHowManyPagesTheyChanged() {
        showView("Inbox")
        for title in ["Alpha errand", "Beta errand"] {
            quickAdd(title)
            assertRowExists(title)
        }

        for (titles, notice) in [
            (["Alpha errand"], "Scheduled 1 page"), (["Alpha errand", "Beta errand"], "Scheduled 2 pages"),
        ] {
            chooseWhen("Today", for: titles)
            XCTAssertTrue(app.staticTexts[notice].waitForExistence(timeout: 5), notice)
        }

        chooseWhen("No date", for: ["Alpha errand", "Beta errand"])
        XCTAssertTrue(app.staticTexts["Cleared 2 dates"].waitForExistence(timeout: 5))
    }

    // qa: IOS-130
    func testSelectModesCompleteOffersEveryPageBackARepeatingOneIncluded() {
        showView("Inbox")
        quickAdd("Alpha errand")
        assertRowExists("Alpha errand")
        quickAdd("Stretch every day")
        assertRowExists("Stretch")
        let finishedDates = { self.pageColumn("(SELECT count(*) FROM completed_set)", titled: "Alpha errand") }

        select(["Alpha errand", "Stretch"])
        app.buttons["Complete"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Completed 2 pages"].waitForExistence(timeout: 5))
        XCTAssertEqual(pageColumn("status", titled: "Alpha errand"), "done")
        XCTAssertEqual(finishedDates(), "1", "the repeating page finished one date")

        app.buttons["Undo"].firstMatch.tap()
        wait(until: { self.pageColumn("status", titled: "Alpha errand") == "not_started" && finishedDates() == "0" })
    }

    // qa: IOS-131
    func testSelectModesWhenPutsEachPagesOwnDateAndRepeatBack() {
        showView("Inbox")
        for (line, title) in [
            ("Alpha errand", "Alpha errand"), ("Beta errand today", "Beta errand"), ("Stretch every day", "Stretch"),
        ] {
            quickAdd(line)
            assertRowExists(title)
        }
        let today = scheduledStart(titled: "Beta errand")
        XCTAssertNotNil(today)

        chooseWhen("Tomorrow", for: ["Alpha errand", "Beta errand"])
        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.waitForExistence(timeout: 5))
        XCTAssertNotEqual(scheduledStart(titled: "Beta errand"), today)
        undo.tap()
        wait(until: {
            self.scheduledStart(titled: "Alpha errand") == nil && self.scheduledStart(titled: "Beta errand") == today
        })
        XCTAssertTrue(waitForDisappearance(of: undo))

        chooseWhen("No date", for: ["Beta errand", "Stretch"])
        XCTAssertTrue(undo.waitForExistence(timeout: 5))
        XCTAssertNil(scheduledStart(titled: "Beta errand"))
        XCTAssertNil(storedRule(titled: "Stretch"))
        undo.tap()
        wait(until: {
            self.scheduledStart(titled: "Beta errand") == today && self.scheduledStart(titled: "Stretch") == today
                && self.storedRule(titled: "Stretch")?.contains("FREQ=DAILY") == true
        })
    }

    // qa: IOS-132
    func testSelectModesMovePutsEachPageBackInItsOwnFolder() {
        addFolder("House")
        addFolder("Errands")
        quickAdd("Alpha errand tomorrow")
        assertRowExists("Alpha errand")
        showView("Upcoming")
        quickAdd("Beta errand tomorrow")
        assertRowExists("Beta errand")
        XCTAssertEqual(folderName(titled: "Alpha errand"), "Errands")
        XCTAssertNil(folderName(titled: "Beta errand"))

        select(["Alpha errand", "Beta errand"])
        app.buttons["Move to folder"].firstMatch.tap()
        let house = app.buttons["House"].firstMatch
        XCTAssertTrue(house.waitForExistence(timeout: 5))
        house.tap()
        XCTAssertTrue(app.staticTexts["Moved 2 pages to House"].waitForExistence(timeout: 5))
        XCTAssertEqual(folderName(titled: "Beta errand"), "House")

        app.buttons["Undo"].firstMatch.tap()
        wait(until: {
            self.folderName(titled: "Alpha errand") == "Errands" && self.folderName(titled: "Beta errand") == nil
        })
    }

    // qa: IOS-128
    func testMoveToFolderFromTheHoldMenuOffersTheOldFolderBack() {
        addFolder("Errands")
        showView("Inbox")
        quickAdd("Buy stamps")
        assertRowExists("Buy stamps")

        holdForMenu(app.collectionViews.staticTexts["Buy stamps"].firstMatch)
        XCTAssertTrue(tapInMenu(app.buttons["Move to folder"].firstMatch))
        XCTAssertTrue(tapInMenu(app.buttons["Errands"].firstMatch))
        XCTAssertTrue(app.staticTexts["Moved to Errands"].waitForExistence(timeout: 5))
        XCTAssertEqual(folderName(titled: "Buy stamps"), "Errands")

        app.buttons["Undo"].firstMatch.tap()
        wait(until: { self.folderName(titled: "Buy stamps") == nil })
    }

    private func addFolder(_ name: String) {
        app.buttons["Switch view"].firstMatch.tap()
        let newFolder = app.buttons["New folder"].firstMatch
        XCTAssertTrue(newFolder.waitForExistence(timeout: Self.timeout))
        newFolder.tap()
        app.typeText("\(name)\n")
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.waitForExistence(timeout: Self.timeout))
    }

    private func folderName(titled title: String) -> String? {
        pageColumn("(SELECT name FROM folders f WHERE f.id = pages.folder_id)", titled: title)
    }

    private func select(_ titles: [String]) {
        app.buttons["Select"].firstMatch.tap()
        for title in titles {
            app.staticTexts[title].firstMatch.tap()
        }
    }

    private func chooseWhen(_ choice: String, for titles: [String]) {
        select(titles)
        app.buttons["When"].firstMatch.tap()
        let item = app.buttons[choice].firstMatch
        XCTAssertTrue(item.waitForExistence(timeout: 5), "When offers \(choice)")
        item.tap()
    }

    // qa: IOS-91
    func testQuickAddsChipsReadAsTheMacsAndSetARepeatAndATag() {
        showView("Inbox")
        quickAdd("Fix the gate #home")
        assertRowExists("Fix the gate")

        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.waitForExistence(timeout: Self.timeout))
        let chips = ["When: No date", "Repeat: Does not repeat", "Priority: No priority", "Tags: No tags"]
            .map { app.buttons[$0].firstMatch }
        for chip in chips {
            XCTAssertTrue(chip.waitForExistence(timeout: 5), "\(chip.label) shows")
        }
        let lefts = chips.map(\.frame.minX)
        XCTAssertEqual(lefts, lefts.sorted(), "in the Mac's order")

        input.tap()
        input.typeText("Water the plants")
        chips[1].tap()
        app.buttons["Every day"].firstMatch.tap()
        XCTAssertTrue(app.buttons["When: Today"].waitForExistence(timeout: 5), "a repeat starts today")
        app.buttons["Tags: No tags"].firstMatch.tap()
        app.buttons["#home"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Tags: #home"].waitForExistence(timeout: 5))
        app.buttons["Add"].firstMatch.tap()

        let settled = expectation(
            for: NSPredicate { _, _ in
                self.storedRule(titled: "Water the plants")?.contains("FREQ=DAILY") == true
                    && self.storedTags(titled: "Water the plants") == "home"
            }, evaluatedWith: nil)
        wait(for: [settled], timeout: 5)
    }

    // qa: IOS-89
    func testATrashedPageIsDeletedForeverAndTheTrashEmpties() {
        showView("Inbox")
        for title in ["Old receipt", "Old flyer"] {
            quickAdd(title)
            assertRowExists(title)
            row(titled: title).swipeLeft()
            app.buttons["Delete"].firstMatch.tap()
            XCTAssertTrue(waitForDisappearance(of: row(titled: title)))
        }
        app.buttons["Switch view"].firstMatch.tap()
        app.buttons["Trash"].firstMatch.tap()

        let receipt = app.cells.containing(.staticText, identifier: "Old receipt").firstMatch
        XCTAssertTrue(receipt.waitForExistence(timeout: Self.timeout))
        XCTAssertTrue(
            app.staticTexts["Deleted today"].firstMatch.exists, "a row dates its delete by the day, as the Mac does")

        receipt.swipeLeft()
        app.buttons["Delete forever"].firstMatch.tap()
        let confirm = app.sheets.buttons["Delete forever"].firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 5), "a permanent delete asks first")
        confirm.tap()
        XCTAssertTrue(waitForDisappearance(of: receipt), "and the page leaves the trash")
        XCTAssertNil(pageId(titled: "Old receipt"), "gone from the workspace, not only the list")

        let trashBar = app.navigationBars["Trash"]
        XCTAssertTrue(trashBar.buttons["Done"].exists)
        XCTAssertFalse(trashBar.buttons["Empty trash"].exists, "the top corners only leave")
        app.buttons["Empty trash"].firstMatch.tap()
        let empty = app.sheets.buttons["Empty trash"].firstMatch
        XCTAssertTrue(empty.waitForExistence(timeout: 5), "emptying asks first")
        empty.tap()
        XCTAssertTrue(app.staticTexts["Nothing deleted"].waitForExistence(timeout: 5), "and the trash is empty")
        XCTAssertNil(pageId(titled: "Old flyer"))
    }

    // qa: IOS-90
    func testAFoldersColorIsSetFromItsMenu() {
        app.buttons["Switch view"].firstMatch.tap()
        let edit = app.buttons["Edit"].firstMatch
        XCTAssertTrue(edit.waitForExistence(timeout: Self.timeout))
        edit.tap()
        let field = app.textFields["New folder"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: Self.timeout))
        field.tap()
        field.typeText("Errands\n")

        let more = app.buttons["More for Errands"].firstMatch
        XCTAssertTrue(more.waitForExistence(timeout: Self.timeout))
        more.tap()
        let color = app.buttons["Color"].firstMatch
        XCTAssertTrue(color.waitForExistence(timeout: 5), "the folder's menu holds Color")
        color.tap()
        let red = app.buttons["Red"].firstMatch
        XCTAssertTrue(red.waitForExistence(timeout: 5), "Color opens the palette")
        red.tap()

        // A palette pick can leave the menu open, as the system's palettes do.
        let noColor = app.buttons["No color"].firstMatch
        if !noColor.waitForExistence(timeout: 2) {
            more.tap()
            color.tap()
        }
        XCTAssertTrue(noColor.waitForExistence(timeout: 5), "a colored folder offers No color, spelled so")
    }

    // qa: IOS-133
    func testDeletingAFolderSaysWhatWentAndUndoBringsTheFolderAndItsPagesBack() {
        addFolder("Reading")
        for title in ["Read the essay", "Return the novel"] {
            quickAdd(title)
            assertRowExists(title)
        }
        select(["Return the novel"])
        app.buttons["Complete"].firstMatch.tap()
        wait(until: { self.pageColumn("status", titled: "Return the novel") == "done" })
        let isTrashed = { (title: String) in self.pageColumn("deleted_at", titled: title) != nil }

        app.buttons["Switch view"].firstMatch.tap()
        let edit = app.buttons["Edit"].firstMatch
        XCTAssertTrue(edit.waitForExistence(timeout: Self.timeout))
        edit.tap()
        let more = app.buttons["More for Reading"].firstMatch
        XCTAssertTrue(more.waitForExistence(timeout: Self.timeout))
        more.tap()
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.waitForExistence(timeout: 5))
        delete.tap()

        XCTAssertTrue(
            app.staticTexts["Deleted “Reading” and its 2 pages"].waitForExistence(timeout: 5),
            "the finished page is counted too")
        XCTAssertTrue(waitForDisappearance(of: more))
        XCTAssertTrue(isTrashed("Read the essay") && isTrashed("Return the novel"))

        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.isHittable, "over the folder manager, not under it")
        undo.tap()
        XCTAssertTrue(more.waitForExistence(timeout: 5), "the folder is back")
        XCTAssertFalse(isTrashed("Read the essay") || isTrashed("Return the novel"), "and so are its pages")
    }

    // qa: IOS-142
    func testHoldingAFolderInTheSwitcherRenamesAndDeletesIt() {
        addFolder("Reading")
        let folder = { (name: String) in
            self.app.buttons.matching(NSPredicate(format: "label == %@", name)).firstMatch
        }

        app.buttons["Switch view"].firstMatch.tap()
        XCTAssertTrue(folder("Trash").waitForExistence(timeout: Self.timeout))
        holdForMenu(folder("Reading"))
        XCTAssertTrue(app.buttons["Color"].firstMatch.waitForExistence(timeout: 5), "the Folders sheet's menu")
        XCTAssertTrue(tapInMenu(app.buttons["Rename"].firstMatch))
        let field = app.alerts.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText(" list")
        app.alerts.buttons["Rename"].firstMatch.tap()
        XCTAssertTrue(folder("Reading list").waitForExistence(timeout: 5))
        XCTAssertTrue(folder("Reading list").isSelected, "the folder on screen is still the one chosen")

        holdForMenu(folder("Reading list"))
        XCTAssertTrue(tapInMenu(app.buttons["Delete"].firstMatch))
        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.waitForExistence(timeout: 5))
        wait(until: { undo.isHittable })
        XCTAssertFalse(folder("Reading list").exists, "the switcher has closed, so Undo isn't under it")
    }

    // qa: IOS-21
    func testScrollingTheCalendarDownShrinksTheBarAndTappingBringsItBack() {
        app.buttons["Calendar"].firstMatch.tap()
        let grid = app.scrollViews.firstMatch
        XCTAssertTrue(grid.waitForExistence(timeout: Self.timeout))
        // The grid opens at the current hour, which in the evening is its end, with no room to scroll down.
        grid.swipeDown()
        grid.swipeUp()

        let show = app.buttons["Show the bar"]
        XCTAssertTrue(show.waitForExistence(timeout: 5), "scrolling down folds the pane switch into one button")
        let list = app.buttons["List"].firstMatch
        XCTAssertFalse(list.isHittable, "and the switch is out of the way")
        XCTAssertTrue(app.buttons["Search"].isHittable, "search stays one tap away")
        XCTAssertTrue(app.buttons["New page"].isHittable, "and so does capture")

        show.tap()
        XCTAssertTrue(list.waitForExistence(timeout: 5))
        XCTAssertTrue(list.isHittable, "one tap brings the bar back")
    }

    // qa: IOS-46
    /// The grid opens on the hour before now, so near either end of the day only one direction scrolls.
    func testAQuickSwipeFromEmptyGridScrollsAndDrawsNoBlock() {
        app.buttons["Calendar"].firstMatch.tap()
        let grid = app.scrollViews.firstMatch
        XCTAssertTrue(grid.waitForExistence(timeout: Self.timeout))

        grid.swipeDown(velocity: .fast)
        grid.swipeUp(velocity: .fast)

        XCTAssertTrue(app.buttons["Show the bar"].waitForExistence(timeout: 5), "the swipe scrolled the grid")
        XCTAssertFalse(textInput("What needs doing?").exists, "and drew no block to open quick add on")
    }

    // qa: IOS-20
    func testAFocusLinkOpensThePageWithTheTimerRunning() throws {
        quickAdd("Write the report today")
        assertRowExists("Write the report")
        let id = try XCTUnwrap(pageId(titled: "Write the report"))

        // Through the system, as a widget's link arrives: `app.open` relaunches the app without the
        // test's workspace, where the page doesn't exist.
        XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: "pikos://page/\(id)?focus=1")))

        XCTAssertTrue(
            app.buttons["Stop timing"].waitForExistence(timeout: Self.timeout),
            "the widget's Focus button opens the page already timing")
    }

    // qa: IOS-41:2
    /// The List widget's own view at each home-screen size, through the debug widget gallery. A
    /// widget's frame grows to hold whatever spills out of it, so it is held to the gallery's size.
    func testEveryHomeScreenSizeOfTheListWidgetCutsALongTitleInsideItself() {
        app.terminate()
        app.launchArguments = ["-PikosWidgetGallery", "list-long"]
        app.launch()

        let sizes = [
            "systemSmall": CGSize(width: 158, height: 158),
            "systemMedium": CGSize(width: 338, height: 158),
            "systemLarge": CGSize(width: 338, height: 354),
        ]
        let longTitle = NSPredicate(format: "label CONTAINS %@", "Get three contractor quotes")
        for (family, size) in sizes {
            let widget = app.otherElements["\(family) widget"]
            XCTAssertTrue(widget.waitForExistence(timeout: Self.timeout), "the \(family) widget is drawn")

            let title = widget.descendants(matching: .any).matching(longTitle).firstMatch
            XCTAssertTrue(title.exists, "the \(family) widget shows the long title")
            let drawn = CGSize(width: widget.frame.width.rounded(), height: widget.frame.height.rounded())
            XCTAssertEqual(drawn, size, "nothing spills out of the \(family) widget")
            XCTAssertTrue(widget.frame.contains(title.frame), "the \(family) widget cuts the long title inside itself")
        }
    }

    // qa: IOS-40
    func testAPageIsStillThereAfterTheAppIsQuitAndOpenedAgain() {
        quickAdd("Buy milk today")
        assertRowExists("Buy milk")

        app.terminate()
        app.launch()

        assertRowExists("Buy milk", "the page outlives the process that wrote it")
    }

    // qa: IOS-114
    func testThePageBeingReadComesBackAfterTheSystemEndsTheApp() {
        quickAdd("Trip notes today")
        assertRowExists("Trip notes")
        app.staticTexts["Trip notes"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout))

        endInBackgroundAndRelaunch()

        let title = textInput("Title")
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout), "the page is open again")
        XCTAssertEqual(title.value as? String, "Trip notes")
    }

    // qa: IOS-115
    func testTheViewAndTheCalendarsSpanComeBackAfterTheSystemEndsTheApp() {
        app.buttons["Switch view"].firstMatch.tap()
        let newFolder = app.buttons["New folder"].firstMatch
        XCTAssertTrue(newFolder.waitForExistence(timeout: Self.timeout))
        newFolder.tap()
        app.typeText("Errands\n")
        quickAdd("Buy stamps")
        assertRowExists("Buy stamps")
        app.staticTexts["Buy stamps"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout))

        endInBackgroundAndRelaunch()

        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout), "the page is open again")
        app.navigationBars.buttons["Back"].firstMatch.tap()
        let switcher = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(switcher.waitForExistence(timeout: Self.timeout))
        XCTAssertEqual(switcher.value as? String, "Errands", "Back goes to the folder it was opened from")

        app.buttons["Calendar"].firstMatch.tap()
        let span = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch
        XCTAssertTrue(span.waitForExistence(timeout: Self.timeout))
        span.tap()
        app.buttons["Three days"].firstMatch.tap()
        let todayHeader = app.descendants(matching: .any).matching(
            NSPredicate(format: "label == %@", Date().formatted(.dateTime.weekday(.wide).month(.wide).day()))
        ).firstMatch
        XCTAssertTrue(todayHeader.waitForExistence(timeout: Self.timeout))

        endInBackgroundAndRelaunch()

        XCTAssertTrue(todayHeader.waitForExistence(timeout: Self.timeout), "the calendar is back, on three days")
    }

    // qa: IOS-116
    func testALinkThatOpensTheAppWinsOverTheViewLeftOff() throws {
        showView("Inbox")

        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: Self.timeout))
        app.terminate()
        app.open(try XCTUnwrap(URL(string: "pikos://today")))

        let switcher = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(switcher.waitForExistence(timeout: Self.timeout))
        let onToday = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == 'Today'"), object: switcher)
        XCTAssertEqual(XCTWaiter().wait(for: [onToday], timeout: Self.timeout), .completed)
    }

    // qa: IOS-175
    /// The link a folder's List widget opens, with Pikos already open and while it is still opening.
    func testAFoldersLinkOpensThatFolder() throws {
        app.buttons["Switch view"].firstMatch.tap()
        let newFolder = app.buttons["New folder"].firstMatch
        XCTAssertTrue(newFolder.waitForExistence(timeout: Self.timeout))
        newFolder.tap()
        app.typeText("Errands\n")
        quickAdd("Buy stamps")
        assertRowExists("Buy stamps")
        let id = try XCTUnwrap(pageColumn("folder_id", titled: "Buy stamps"))
        let link = try XCTUnwrap(URL(string: "pikos://folder/\(id)"))
        let switcher = app.buttons["Switch view"].firstMatch
        let onErrands = NSPredicate(format: "value == 'Errands'")

        showView("Inbox")
        XCUIDevice.shared.system.open(link)
        wait(for: [expectation(for: onErrands, evaluatedWith: switcher)], timeout: Self.timeout)

        app.terminate()
        app.launchEnvironment["PIKOS_OPEN_DELAY_MS"] = "8000"
        app.launch()
        XCUIDevice.shared.system.open(link)
        wait(for: [expectation(for: onErrands, evaluatedWith: switcher)], timeout: Self.timeout)
        assertRowExists("Buy stamps")
    }

    // qa: IOS-176
    func testALinkToAFolderThatIsGoneSaysSo() throws {
        XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: "pikos://folder/\(UUID().uuidString)")))

        XCTAssertTrue(app.staticTexts["That folder no longer exists."].waitForExistence(timeout: Self.timeout))
    }

    // qa: IOS-42
    /// The link New Page's control opens when its words are set to `#home`.
    func testTheNewPageControlsLinkOpensQuickAddHoldingItsWordsAndALineTypedAfterLands() throws {
        var link = URLComponents(string: "pikos://quick-add")!
        link.queryItems = [URLQueryItem(name: "text", value: "#home ")]
        app.open(try XCTUnwrap(link.url))

        let input = textInput("What needs doing?")
        XCTAssertTrue(input.waitForExistence(timeout: Self.timeout), "quick add opens")
        XCTAssertEqual(input.value as? String, "#home ", "holding the control's words")
        input.typeText("Fix the sink today")
        app.buttons["Add"].firstMatch.tap()

        assertRowExists("Fix the sink", "the line typed after the words lands, titled without the tag")
        let tagged = expectation(
            for: NSPredicate { _, _ in self.storedTags(titled: "Fix the sink") == "home" }, evaluatedWith: nil)
        wait(for: [tagged], timeout: 5)
    }

    // qa: IOS-73
    /// The link the List widget's add button opens on Today.
    func testALinkNamingADayOpensQuickAddOnThatDayWithNothingTyped() throws {
        var link = URLComponents(string: "pikos://quick-add")!
        link.queryItems = [URLQueryItem(name: "text", value: "today ")]
        app.open(try XCTUnwrap(link.url))

        let input = textInput("What needs doing?")
        XCTAssertTrue(input.waitForExistence(timeout: Self.timeout), "quick add opens")
        XCTAssertTrue(app.buttons["When: Today"].waitForExistence(timeout: 5), "on today")
        XCTAssertTrue((input.value as? String ?? "").isEmpty, "with nothing typed")
    }

    // qa: IOS-107
    func testTheIconsQuickActionsOpenQuickAddSearchAndABlankPage() {
        app.buttons["Switch view"].firstMatch.tap()
        app.buttons["Settings"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: Self.timeout))

        chooseQuickAction("Quick Add")
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.waitForExistence(timeout: Self.timeout), "quick add takes the place of Settings")

        chooseQuickAction("Search")
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: Self.timeout))
        XCTAssertTrue(waitForDisappearance(of: line), "with no sheet left over search")

        chooseQuickAction("New Page")
        let title = textInput("Title")
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout), "a blank page opens")
        let focused = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: title)
        XCTAssertEqual(XCTWaiter().wait(for: [focused], timeout: Self.timeout), .completed, "ready for its title")
        title.typeText("Garden plan")
        app.navigationBars.buttons.firstMatch.tap()
        showView("Inbox")
        assertRowExists("Garden plan")
    }

    // qa: IOS-108
    func testAQuickActionLaunchesTheAppWhenItWasNotRunning() {
        app.terminate()

        chooseQuickAction("Quick Add")

        XCTAssertTrue(textInput("What needs doing?").waitForExistence(timeout: Self.timeout))
    }

    // qa: IOS-74
    func testPickingADayByHandTakesTheTypedDayOutOfTheLine() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.waitForExistence(timeout: Self.timeout))
        input.tap()
        input.typeText("Fix the sink tomorrow")
        let when = app.buttons["When: Tomorrow"].firstMatch
        XCTAssertTrue(when.waitForExistence(timeout: 5), "the typed day is read")

        when.tap()
        app.buttons["Today"].firstMatch.tap()
        XCTAssertTrue(app.buttons["When: Today"].waitForExistence(timeout: 5))
        XCTAssertEqual(
            (input.value as? String)?.trimmingCharacters(in: .whitespaces), "Fix the sink",
            "the typed day leaves the line")
        app.buttons["Add"].firstMatch.tap()

        assertRowExists("Fix the sink", "and the page is on the day picked")
    }

    // qa: IOS-75
    func testASubtitleAndABodyWrittenInQuickAddAreThePagesOwn() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.waitForExistence(timeout: Self.timeout))
        input.tap()
        input.typeText("Trip notes today")
        let subtitle = textInput("Subtitle")
        subtitle.tap()
        subtitle.typeText("For the weekend")
        let body = app.webViews.firstMatch
        XCTAssertTrue(body.waitForExistence(timeout: Self.timeout), "the page editor is in the sheet")
        body.tap()
        app.typeText("Pack the charger")
        app.buttons["Add"].firstMatch.tap()

        assertRowExists("Trip notes")
        app.staticTexts["Trip notes"].firstMatch.tap()
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the charger"].waitForExistence(timeout: Self.timeout),
            "what was written in the editor opens as the page's body, typed up to the tap on Add")
        XCTAssertEqual(textInput("Subtitle").value as? String, "For the weekend", "under its subtitle")
    }

    // qa: IOS-117
    func testAHalfTypedQuickAddIsOfferedAgainAfterTheSystemEndsTheApp() {
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.waitForExistence(timeout: Self.timeout))
        input.tap()
        input.typeText("Trip notes today")
        let subtitle = textInput("Subtitle")
        subtitle.tap()
        subtitle.typeText("For the weekend")
        let body = app.webViews.firstMatch
        XCTAssertTrue(body.waitForExistence(timeout: Self.timeout))
        body.tap()
        app.typeText("Pack the charger")

        endInBackgroundAndRelaunch()

        app.buttons["New page"].firstMatch.tap()
        XCTAssertTrue(textInput("What needs doing?").waitForExistence(timeout: Self.timeout))
        XCTAssertEqual(textInput("What needs doing?").value as? String, "Trip notes today")
        XCTAssertEqual(textInput("Subtitle").value as? String, "For the weekend")
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the charger"].waitForExistence(timeout: Self.timeout),
            "the body typed up to leaving is there too")
        app.buttons["Cancel"].firstMatch.tap()

        endInBackgroundAndRelaunch()

        app.buttons["New page"].firstMatch.tap()
        XCTAssertTrue(textInput("Subtitle").waitForExistence(timeout: Self.timeout))
        XCTAssertNotEqual(textInput("Subtitle").value as? String, "For the weekend", "a cancelled page isn't offered")
    }

    // qa: IOS-19
    /// A workspace a test build made under a migration number that now means something else.
    func testAWorkspaceFromAnotherBuildIsSetAsideAndANewOneWorks() {
        showView("Inbox")
        assertRowExists("Nothing here yet")
        app.terminate()
        alterWorkspace("UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = 13")
        app.launch()

        let note = app.alerts["Started a new workspace"]
        XCTAssertTrue(note.waitForExistence(timeout: Self.timeout), "the reader is told, once")
        note.buttons["OK"].tap()
        quickAdd("Buy milk today")
        assertRowExists("Buy milk", "and capture writes to the new workspace")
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
        XCTAssertTrue(newFolder.waitForExistence(timeout: Self.timeout))
        newFolder.tap()
        app.typeText("Errands\n")
        XCTAssertTrue(
            app.buttons["Switch view"].firstMatch.waitForExistence(timeout: Self.timeout),
            "naming the folder in place opens it")

        quickAdd("Buy stamps")
        assertRowExists("Buy stamps", "the new page is in the folder on screen")
        XCTAssertFalse(app.buttons["View"].exists, "and no notice points somewhere else")
    }

    // qa: IOS-54
    /// A line with no date added in Upcoming is dated today, Upcoming's first day, so it stays in view.
    func testAPageAddedInUpcomingStaysInUpcoming() {
        showView("Upcoming")
        quickAdd("Call the plumber")
        assertRowExists("Call the plumber", "the new page is in the view on screen")
    }

    // qa: IOS-04:2
    /// The checkbox sits beside the link rather than inside it, so it has to be proven to land.
    func testTickingAPageMovesItOutOfTheOpenList() {
        quickAdd("Buy milk today")
        assertRowExists("Buy milk")

        row(titled: "Buy milk").buttons["Mark as done"].firstMatch.tap()

        XCTAssertTrue(
            waitForDisappearance(of: app.staticTexts["Buy milk"]),
            "a ticked page leaves the open list")
        XCTAssertTrue(
            app.buttons["Completed (1)"].waitForExistence(timeout: Self.timeout),
            "and is counted as finished")
    }

    // qa: IOS-04:2
    func testTheCompletedSectionLoadsAgainAfterSwitchingViews() {
        showView("Inbox")
        quickAdd("Buy milk")
        assertRowExists("Buy milk")
        app.buttons["Mark as done"].firstMatch.tap()
        let completed = app.buttons["Completed (1)"]
        XCTAssertTrue(completed.waitForExistence(timeout: Self.timeout))
        completed.tap()
        assertRowExists("Buy milk", "opening the section shows what was finished")

        showView("Start here")
        showView("Inbox")

        XCTAssertTrue(completed.waitForExistence(timeout: Self.timeout))
        XCTAssertEqual(completed.value as? String, "Collapsed", "a view switched to starts with the section closed")
        completed.tap()
        assertRowExists("Buy milk", "and opening it loads that view's finished pages")
        XCTAssertFalse(app.staticTexts["Loading…"].exists)
    }

    // qa: IOS-05:3
    func testSearchFindsAPageByItsTitle() {
        quickAdd("Quarterly review today")
        assertRowExists("Quarterly review")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: Self.timeout))
        let focused = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: field)
        XCTAssertEqual(
            XCTWaiter().wait(for: [focused], timeout: 2), .completed,
            "the field has the keyboard as search opens, without a tap of its own")
        field.typeText("quarterly")

        let result = app.buttons["Quarterly review"]
        XCTAssertTrue(result.waitForExistence(timeout: Self.timeout), "full-text search should find it")

        result.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout), "a result opens its page")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(result.waitForExistence(timeout: Self.timeout), "and Back returns to the results")

        app.navigationBars.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(waitForDisappearance(of: field), "Back closes search")
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.isHittable, "onto the list it was opened from")
    }

    // qa: IOS-05:3
    func testSearchCountsCompletedMatchesAndOffersTheToggleOnlyWhenOneMatches() {
        quickAdd("Quarterly review today")
        assertRowExists("Quarterly review")
        row(titled: "Quarterly review").buttons["Mark as done"].firstMatch.tap()
        XCTAssertTrue(waitForDisappearance(of: app.staticTexts["Quarterly review"]))
        quickAdd("Quarterly budget today")
        assertRowExists("Quarterly budget")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: Self.timeout))
        field.typeText("quarterly")
        let show = app.buttons["Show completed (1)"]
        XCTAssertTrue(show.waitForExistence(timeout: Self.timeout), "the finished match is counted")
        show.tap()
        XCTAssertTrue(
            app.buttons["Hide completed (1)"].waitForExistence(timeout: Self.timeout),
            "and still counted once shown")

        field.typeText(" budget")
        XCTAssertTrue(app.buttons["Quarterly budget"].waitForExistence(timeout: Self.timeout))
        XCTAssertTrue(
            waitForDisappearance(of: app.buttons["Hide completed (1)"]),
            "no toggle once nothing finished matches")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label CONTAINS 'completed ('")).firstMatch.exists)
    }

    // qa: IOS-138
    func testAFolderChipInSearchFindsThatFolderWhenAnotherHasItsFirstWord() {
        addFolder("Work")
        quickAdd("Ship the build")
        assertRowExists("Ship the build")
        addFolder("Work Admin")
        quickAdd("File the expenses")
        assertRowExists("File the expenses")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: Self.timeout))
        field.typeText("admin")
        let chip = app.buttons["Work Admin"].firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: Self.timeout), "the folder is offered as it's typed")
        chip.tap()

        XCTAssertTrue(
            app.buttons["File the expenses"].waitForExistence(timeout: Self.timeout), "its own page is found")
        XCTAssertFalse(app.buttons["Ship the build"].exists, "and not the page in Work")
    }

    // qa: IOS-139
    func testSearchsNextSevenDaysChipFindsAPageSixDaysOut() {
        quickAdd("Renew the visa in 6 days")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: Self.timeout))
        field.typeText("next")
        let chip = app.buttons["Next 7 days"].firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: Self.timeout), "the chip names the days it covers")
        chip.tap()

        XCTAssertTrue(app.buttons["Renew the visa"].waitForExistence(timeout: Self.timeout))
    }

    // qa: IOS-140
    func testASwipeInFromTheLeftEdgeLeavesSearch() {
        quickAdd("Quarterly review today")
        assertRowExists("Quarterly review")
        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: Self.timeout))
        field.typeText("quarterly")
        XCTAssertTrue(app.buttons["Quarterly review"].waitForExistence(timeout: Self.timeout))
        let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.4))

        edge.press(
            forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.4)),
            withVelocity: .slow, thenHoldForDuration: 0.5)
        XCTAssertTrue(app.buttons["Quarterly review"].isHittable, "a swipe let go early stays in search")

        edge.press(
            forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.4)))
        XCTAssertTrue(waitForDisappearance(of: field), "a full one leaves it")
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.isHittable, "for the list it was opened from")
    }

    // qa: IOS-84
    func testASearchResultHeldMovesToTodayFromItsMenu() {
        showView("Inbox")
        quickAdd("Renew the passport")
        assertRowExists("Renew the passport")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: Self.timeout))
        field.typeText("passport")
        let result = app.buttons["Renew the passport"]
        XCTAssertTrue(result.waitForExistence(timeout: Self.timeout))

        result.press(forDuration: 1.0)
        let today = app.buttons["Today"].firstMatch
        XCTAssertTrue(today.waitForExistence(timeout: Self.timeout), "a held result offers the list's menu")
        XCTAssertTrue(app.buttons["Move to folder"].exists, "with the same moves a list row's has")
        today.tap()

        XCTAssertTrue(
            app.staticTexts["“Renew the passport” moved to Today"].waitForExistence(timeout: 5),
            "the page moves to today from where it was found")
        XCTAssertTrue(
            app.staticTexts["Today"].waitForExistence(timeout: Self.timeout), "and the result shows its new date")
    }

    // qa: IOS-05:3
    func testSearchSuggestsThePageLastOpenedBeforeAnythingIsTyped() {
        quickAdd("Trip notes today")
        assertRowExists("Trip notes")
        app.staticTexts["Trip notes"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout))
        app.navigationBars.buttons.firstMatch.tap()

        app.buttons["Search"].firstMatch.tap()
        XCTAssertTrue(
            app.buttons["Trip notes"].waitForExistence(timeout: Self.timeout),
            "the page just opened is offered with the field still empty")
    }

    // qa: IOS-06
    func testAReminderSetInThePageHeaderIsKept() {
        quickAdd("Call the dentist today at 11pm")
        allowNotificationsIfAsked()
        assertRowExists("Call the dentist")
        app.collectionViews.staticTexts["Call the dentist"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout))

        let chip = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reminders:'")).firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: Self.timeout), "a scheduled page shows its reminders")
        chip.tap()
        app.buttons["30 min before"].firstMatch.tap()
        XCTAssertTrue(
            app.buttons["Reminders: 30 min"].waitForExistence(timeout: Self.timeout), "the chip names the new lead")

        app.navigationBars.buttons.firstMatch.tap()
        app.collectionViews.staticTexts["Call the dentist"].firstMatch.tap()
        XCTAssertTrue(
            app.buttons["Reminders: 30 min"].waitForExistence(timeout: Self.timeout), "and it is still there on reopening")
    }

    // qa: IOS-119
    func testAReminderChangedElsewhereShowsOnTheOpenPage() {
        openPageAlteredElsewhere(
            "Call the dentist", typed: "Call the dentist today at 11pm",
            """
            INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
            SELECT 'from-the-mac', id, 120, created_at FROM pages WHERE title = 'Call the dentist'
            """)

        XCTAssertTrue(
            app.buttons["Reminders: 2 hr"].waitForExistence(timeout: Self.timeout),
            "the chip on the open page names the lead set on the other device")
    }

    // qa: IOS-120
    func testAPageTrashedElsewhereSaysSoAndCanBeRestoredOrClosed() {
        let trash = """
            UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Trip notes'
            """
        openPageAlteredElsewhere("Trip notes", typed: "Trip notes today", trash)
        let message = app.staticTexts["This page is in the Trash."]
        XCTAssertTrue(message.waitForExistence(timeout: Self.timeout), "the open page says it was trashed")
        XCTAssertFalse(textInput("Title").isEnabled, "and its title takes no typing")

        app.buttons["Restore"].firstMatch.tap()
        XCTAssertTrue(waitForDisappearance(of: message), "restoring takes the bar away")
        XCTAssertTrue(textInput("Title").isEnabled, "and the page can be written in again")
        XCTAssertNil(pageColumn("deleted_at", titled: "Trip notes"), "the page is out of the trash")

        alterWhileAway(trash)
        XCTAssertTrue(message.waitForExistence(timeout: Self.timeout))
        app.buttons["Close"].firstMatch.tap()
        XCTAssertTrue(waitForDisappearance(of: textInput("Title")), "closing leaves the page")
        XCTAssertFalse(app.staticTexts["Trip notes"].exists, "which the list no longer shows")
    }

    // qa: IOS-121
    func testPullingTheListDownShowsWhatChangedElsewhere() {
        quickAdd("Trip notes today")
        assertRowExists("Trip notes")
        alterWorkspace(
            "UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Trip notes'")
        let trashed = row(titled: "Trip notes")
        XCTAssertTrue(trashed.exists, "the list shows it until it's read again")

        pullDown(on: trashed)

        XCTAssertTrue(waitForDisappearance(of: trashed), "the pull reads the list again")
        let spinner = app.collectionViews.activityIndicators.firstMatch
        XCTAssertTrue(waitForDisappearance(of: spinner), "and the pull ends")
    }

    private func openPageAlteredElsewhere(_ title: String, typed line: String, _ sql: String) {
        quickAdd(line)
        allowNotificationsIfAsked()
        assertRowExists(title)
        app.collectionViews.staticTexts[title].firstMatch.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout))
        alterWhileAway(sql)
    }

    /// A change from another device, as the open app meets it: the workspace differs when it comes
    /// back to the front and reads again.
    private func alterWhileAway(_ sql: String) {
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: Self.timeout), "the app is put away")
        alterWorkspace(sql)
        app.activate()
    }

    // qa: IOS-92
    func testThePageMenuOffersARemindersAndThePagesInfo() {
        quickAdd("Renew the passport today at 11pm")
        allowNotificationsIfAsked()
        assertRowExists("Renew the passport")
        app.collectionViews.staticTexts["Renew the passport"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout))

        app.buttons["Page options"].firstMatch.tap()
        let any = app.descendants(matching: .any)
        XCTAssertTrue(
            any.matching(NSPredicate(format: "label BEGINSWITH 'Created '")).firstMatch
                .waitForExistence(timeout: 5),
            "the menu says when the page was made")
        XCTAssertTrue(any.matching(NSPredicate(format: "label BEGINSWITH 'Updated '")).firstMatch.exists)
        XCTAssertTrue(any.matching(NSPredicate(format: "label == '0 words'")).firstMatch.exists)
        XCTAssertTrue(any.matching(NSPredicate(format: "label == '< 1 min read'")).firstMatch.exists)

        app.buttons["Reminder"].firstMatch.tap()
        app.buttons["30 min before"].firstMatch.tap()
        XCTAssertTrue(
            app.buttons["Reminders: 30 min"].waitForExistence(timeout: Self.timeout),
            "a lead picked from the page menu reaches the header's chip")
    }

    // qa: IOS-106
    func testAPageIsSharedFromItsMenuAsAFileNamedAfterIt() {
        quickAdd("Packing list today")
        assertRowExists("Packing list")
        app.collectionViews.staticTexts["Packing list"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout))

        app.buttons["Page options"].firstMatch.tap()
        let share = app.buttons["Share…"].firstMatch
        XCTAssertTrue(share.waitForExistence(timeout: 5), "the page menu offers Share")
        share.tap()

        XCTAssertTrue(
            app.otherElements["ActivityListView"].firstMatch.waitForExistence(timeout: Self.timeout),
            "the system share sheet opens")
        let named = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS 'Packing list'"))
        XCTAssertTrue(named.firstMatch.exists, "holding the page under its title")
    }

    // qa: IOS-95
    func testALengthPickedInTheTimeDrawerSetsTheEndAndPickedAgainTakesItAway() {
        openPageAtThree()
        app.buttons["Page options"].firstMatch.tap()
        app.buttons["When"].firstMatch.tap()
        app.buttons["Pick a time…"].firstMatch.tap()

        let hour = app.buttons["Lasts 1h"].firstMatch
        XCTAssertTrue(hour.waitForExistence(timeout: 5), "a timed page is offered the Mac's lengths")
        let onItsDay = app.descendants(matching: .any)["Page on its day"].firstMatch
        XCTAssertEqual(onItsDay.value as? String, "3:00pm")

        hour.tap()
        XCTAssertEqual(onItsDay.value as? String, "3:00pm – 4:00pm", "a length sets an end")

        hour.tap()
        XCTAssertEqual(onItsDay.value as? String, "3:00pm", "the same length again takes it away")
    }

    // qa: IOS-147
    func testAPagesTimeIsTypedAndItsDateChangedApart() {
        openPageAtThree()
        app.buttons["Time: 3:00pm"].firstMatch.tap()
        let line = app.textFields["Type a time"].firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 5), "the time opens a drawer with a line to type in")
        line.tap()
        line.typeText("9:05 for 45m\n")

        let time = app.buttons["Time: 9:05am – 9:50am"].firstMatch
        XCTAssertTrue(time.waitForExistence(timeout: 5), "an exact time and length, with no dragging")
        XCTAssertEqual(scheduledStart(titled: "Pay the rent"), "\(storedDay(0))T09:05:00")

        app.buttons["When: Today"].firstMatch.tap()
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.waitForExistence(timeout: 5), "the date opens the days")
        tomorrow.tap()

        wait { self.scheduledStart(titled: "Pay the rent") == "\(self.storedDay(1))T09:05:00" }
        XCTAssertTrue(time.exists, "the day moved and the time stayed")
    }

    // qa: IOS-148
    func testAPageIsCarriedTappedAndDrawnOutOnItsDayInTheTimeDrawer() {
        openPageAtThree()
        app.buttons["Time: 3:00pm"].firstMatch.tap()
        let onItsDay = app.descendants(matching: .any)["Page on its day"].firstMatch
        XCTAssertTrue(onItsDay.waitForExistence(timeout: 5), "the drawer opens scrolled to the page")

        let block = onItsDay.frame
        let hour: CGFloat = 64
        let held = CGPoint(x: block.midX, y: block.midY)
        TouchPath(stops: [
            .init(point: held, hold: 0.6),
            .init(point: CGPoint(x: held.x, y: held.y + hour), hold: 0.3),
        ]).perform()
        XCTAssertEqual(onItsDay.value as? String, "4:00pm", "held and carried an hour down")

        let threeOClock = CGPoint(x: block.midX, y: block.minY + 2)
        TouchPath(stops: [.init(point: threeOClock, hold: 0.05)]).perform()
        XCTAssertEqual(onItsDay.value as? String, "3:00pm", "a tap on an hour puts it there")

        let fiveOClock = CGPoint(x: block.midX, y: block.minY + 2 + hour * 2)
        TouchPath(stops: [
            .init(point: fiveOClock, hold: 0.6),
            .init(point: CGPoint(x: fiveOClock.x, y: fiveOClock.y + hour * 0.875), hold: 0.3),
        ]).perform()
        XCTAssertEqual(onItsDay.value as? String, "5:00pm – 6:00pm", "empty grid held and drawn out sets a length")

        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Time: 5:00pm – 6:00pm"].waitForExistence(timeout: 5), "and it saves on closing")
    }

    // qa: IOS-149
    func testAnAllDayPageIsGivenATimeAndMadeAllDayAgain() {
        showView("Inbox")
        quickAdd("Pay the rent today")
        showView("Today")
        openPage("Pay the rent")
        app.buttons["Add time"].firstMatch.tap()
        let line = app.textFields["Type a time"].firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 5))
        line.tap()
        line.typeText("3pm\n")
        allowNotificationsIfAsked()

        let time = app.buttons["Time: 3:00pm"].firstMatch
        XCTAssertTrue(time.waitForExistence(timeout: 5), "the page is at a time on the day it had")
        time.tap()
        app.buttons["All day"].firstMatch.tap()

        XCTAssertTrue(app.buttons["Add time"].waitForExistence(timeout: 5))
        XCTAssertEqual(scheduledStart(titled: "Pay the rent"), storedDay(0), "the time goes and the day stays")
    }

    // qa: IOS-163
    func testARepeatingPagesDateChipSaysThatItRepeats() {
        quickAdd("Water the plants today every day")
        openPage("Water the plants")

        XCTAssertTrue(app.buttons["Repeats: Today"].waitForExistence(timeout: 5))
    }

    private func openPageAtThree() {
        quickAdd("Pay the rent today at 3pm")
        allowNotificationsIfAsked()
        openPage("Pay the rent")
    }

    private func openPage(_ title: String) {
        assertRowExists(title)
        app.collectionViews.staticTexts[title].firstMatch.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout))
    }

    private func storedDay(_ daysFromToday: Int) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        let day = Calendar.current.date(byAdding: .day, value: daysFromToday, to: Date()) ?? Date()
        return formatter.string(from: day)
    }

    // qa: IOS-93
    func testAFolderNamedInThePagesFolderSearchIsMadeAndHoldsThePage() {
        showView("Inbox")
        quickAdd("Return the drill")
        app.collectionViews.staticTexts["Return the drill"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout))

        app.buttons["Folder: Inbox"].firstMatch.tap()
        let search = app.searchFields["Search or create…"].firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5), "the folder chip opens a search")
        search.tap()
        search.typeText("Garage")
        app.buttons["Create “Garage”"].firstMatch.tap()

        XCTAssertTrue(
            app.buttons["Folder: Garage"].waitForExistence(timeout: Self.timeout),
            "the new folder holds the page")
    }

    // qa: IOS-07:3
    /// The desktop's week-of-the-month preset and an end, both saved and read back through the rule layer.
    func testAMonthlyWeekdayRepeatWithAnEndIsKept() {
        quickAdd("Book club today")
        assertRowExists("Book club")

        openRepeat("Book club")
        let preset = app.buttons.matching(
            NSPredicate(format: "label MATCHES 'Every month on the .+ [A-Z][a-z]+day'")
        ).firstMatch
        XCTAssertTrue(preset.waitForExistence(timeout: Self.timeout), "the week-of-the-month preset is offered")
        let presetLabel = preset.label
        preset.tap()
        XCTAssertTrue(waitForDisappearance(of: preset), "a preset applies on the tap and closes the sheet")

        openRepeat("Book club")
        app.collectionViews.firstMatch.swipeUp()
        let ends = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Ends'")).firstMatch
        XCTAssertTrue(ends.waitForExistence(timeout: Self.timeout), "a repeating page can say when it stops")
        ends.tap()
        app.buttons["After"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["10 times"].waitForExistence(timeout: Self.timeout))
        app.buttons["Done"].firstMatch.tap()

        openRepeat("Book club")
        XCTAssertTrue(app.buttons[presetLabel].waitForExistence(timeout: Self.timeout))
        app.collectionViews.firstMatch.swipeUp()
        XCTAssertTrue(
            app.staticTexts["10 times"].waitForExistence(timeout: Self.timeout), "the end is still there on reopening")
    }

    // qa: IOS-08
    func testTheMonthViewOpensADayWhenOneIsTapped() {
        app.buttons["Calendar"].firstMatch.tap()
        let title = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))
        title.tap()
        app.buttons["Month"].firstMatch.tap()

        let today = app.buttons.matching(NSPredicate(format: "label CONTAINS ', today, '")).firstMatch
        XCTAssertTrue(today.waitForExistence(timeout: Self.timeout), "the month shows today")
        today.tap()
        XCTAssertTrue(
            app.otherElements["Week"].waitForExistence(timeout: Self.timeout), "and tapping it lands on the day view")
    }

    // qa: IOS-09:2
    func testAnInboxRearrangedByHandKeepsItsOrderAfterARelaunch() {
        showView("Inbox")
        for title in ["Alpha errand", "Beta errand", "Gamma errand"] {
            quickAdd(title)
            assertRowExists(title)
        }
        app.buttons["Select"].firstMatch.tap()

        let handle = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder' AND label CONTAINS 'Gamma'")).firstMatch
        XCTAssertTrue(handle.waitForExistence(timeout: Self.timeout), "select mode shows reorder handles")
        let alpha = app.staticTexts["Alpha errand"].firstMatch
        handle.press(forDuration: 0.6, thenDragTo: alpha, withVelocity: .slow, thenHoldForDuration: 0.5)

        app.buttons["Done"].firstMatch.tap()
        let gamma = app.staticTexts["Gamma errand"].firstMatch
        XCTAssertTrue(gamma.waitForExistence(timeout: Self.timeout))
        XCTAssertLessThan(gamma.frame.minY, alpha.frame.minY, "the dragged row stays above the one it was dropped on")

        app.terminate()
        app.launch()
        showView("Inbox")
        XCTAssertTrue(gamma.waitForExistence(timeout: Self.timeout))
        XCTAssertLessThan(gamma.frame.minY, alpha.frame.minY, "the order was saved, not just drawn")
    }

    // qa: IOS-10
    /// The menu is spring-loaded: a page held over the title opens it, and a folder in it takes the drop.
    func testAPageCarriedOntoAFolderInTheSwitcherMovesThere() {
        app.buttons["Switch view"].firstMatch.tap()
        let newFolder = app.buttons["New folder"].firstMatch
        XCTAssertTrue(newFolder.waitForExistence(timeout: Self.timeout))
        newFolder.tap()
        app.typeText("Errands\n")
        showView("Inbox")
        quickAdd("Buy stamps")
        let page = app.staticTexts["Buy stamps"].firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: Self.timeout))

        let switcher = app.buttons["Switch view"].firstMatch
        switcher.tap()
        let folder = app.buttons.matching(NSPredicate(format: "label == 'Errands' OR label BEGINSWITH 'Errands, '")).firstMatch
        XCTAssertTrue(folder.waitForExistence(timeout: Self.timeout))
        let folderPoint = CGPoint(x: folder.frame.midX, y: folder.frame.midY)
        // On the strip of list left showing: the middle of the dimmed screen is under the menu.
        app.buttons["Close menu"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(waitForDisappearance(of: folder), "the menu closes before the drag")

        TouchPath(stops: [
            .init(point: CGPoint(x: page.frame.midX, y: page.frame.midY), hold: 1.2),
            .init(point: CGPoint(x: switcher.frame.midX, y: switcher.frame.midY), hold: 1.6),
            .init(point: folderPoint, hold: 0.8),
        ]).perform()

        XCTAssertTrue(
            app.staticTexts["Moved to Errands"].waitForExistence(timeout: 5), "the drop files the page and says where")
        XCTAssertTrue(waitForDisappearance(of: page), "and it leaves the Inbox")
    }

    // qa: IOS-83
    func testAPageCarriedOntoTodayInTheSwitcherMovesToToday() throws {
        showView("Inbox")
        quickAdd("Post the parcel")
        let page = app.staticTexts["Post the parcel"].firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: Self.timeout))

        let switcher = app.buttons["Switch view"].firstMatch
        switcher.tap()
        let trash = app.buttons["Trash"].firstMatch
        XCTAssertTrue(trash.waitForExistence(timeout: Self.timeout))
        // The bar has a Today of its own; the menu's is the one inside the drawer.
        let today = app.buttons.matching(NSPredicate(format: "label == 'Today' OR label BEGINSWITH 'Today, '"))
            .allElementsBoundByIndex.first { $0.frame.minX < trash.frame.maxX && $0.frame.minY < trash.frame.minY }
        let todayFrame = try XCTUnwrap(today?.frame, "the menu lists Today")
        let todayPoint = CGPoint(x: todayFrame.midX, y: todayFrame.midY)
        app.buttons["Close menu"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(waitForDisappearance(of: trash), "the menu closes before the drag")

        TouchPath(stops: [
            .init(point: CGPoint(x: page.frame.midX, y: page.frame.midY), hold: 1.2),
            .init(point: CGPoint(x: switcher.frame.midX, y: switcher.frame.midY), hold: 1.6),
            .init(point: todayPoint, hold: 0.8),
        ]).perform()

        XCTAssertTrue(
            app.staticTexts["“Post the parcel” moved to Today"].waitForExistence(timeout: 5),
            "the drop sends the page to today and says so")
        showView("Today")
        XCTAssertTrue(page.waitForExistence(timeout: Self.timeout), "and it shows on Today")
    }

    // qa: IOS-70
    func testTheMenuButtonOpensADrawerThatHoldsSettingsAndClosesFromTheStrip() {
        let menu = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(menu.waitForExistence(timeout: Self.timeout))
        XCTAssertFalse(app.buttons["Settings"].exists, "Settings has left the header")

        menu.tap()
        let trash = app.buttons["Trash"].firstMatch
        XCTAssertTrue(trash.waitForExistence(timeout: Self.timeout), "the menu holds the trash")
        XCTAssertLessThan(trash.frame.maxX, app.frame.maxX - 40, "and leaves a strip of the list beside it")
        app.buttons["Close menu"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(waitForDisappearance(of: trash), "a tap on the strip closes it")

        menu.tap()
        app.buttons["Settings"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: Self.timeout), "and Settings opens from it")
    }

    // qa: IOS-71
    func testASwipeInFromTheLeftEdgeOpensTheMenuAndASwipeBackClosesIt() {
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.waitForExistence(timeout: Self.timeout))

        app.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.5)))
        let trash = app.buttons["Trash"].firstMatch
        XCTAssertTrue(trash.waitForExistence(timeout: Self.timeout), "the swipe opens the menu")

        app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.6))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.05, dy: 0.6)))
        XCTAssertTrue(waitForDisappearance(of: trash), "and a swipe back closes it")
    }

    // qa: IOS-09:2
    func testFoldersRearrangedOnThePhoneKeepTheirOrderAfterARelaunch() {
        app.buttons["Switch view"].firstMatch.tap()
        let edit = app.buttons["Edit"].firstMatch
        XCTAssertTrue(edit.waitForExistence(timeout: Self.timeout))
        edit.tap()
        let field = app.textFields["New folder"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: Self.timeout))
        field.tap()
        field.typeText("Alpha\n")
        field.typeText("Beta\n")

        let handle = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder' AND label CONTAINS 'Beta'")).firstMatch
        XCTAssertTrue(handle.waitForExistence(timeout: Self.timeout), "the folder manager shows reorder handles")
        handle.press(forDuration: 0.6, thenDragTo: app.textFields["Alpha"].firstMatch, withVelocity: .slow, thenHoldForDuration: 0.5)
        app.navigationBars["Folders"].buttons["Done"].tap()

        app.terminate()
        app.launch()
        app.buttons["Switch view"].firstMatch.tap()
        let folder = { (name: String) in
            self.app.buttons.matching(NSPredicate(format: "label == %@ OR label BEGINSWITH %@", name, "\(name), ")).firstMatch
        }
        XCTAssertTrue(folder("Beta").waitForExistence(timeout: Self.timeout))
        XCTAssertLessThan(folder("Beta").frame.minY, folder("Alpha").frame.minY, "the order was saved, not just drawn")
    }

    // qa: IOS-11
    /// The one flow that crosses into the webview, so it proves the editor bundle shipped.
    func testOpeningAPageShowsTheEditor() {
        quickAdd("Trip notes today")
        assertRowExists("Trip notes")

        app.staticTexts["Trip notes"].firstMatch.tap()

        let title = textInput("Title")
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout), "the editor opens on the page")
        XCTAssertEqual(title.value as? String, "Trip notes")
        XCTAssertTrue(
            app.webViews.firstMatch.waitForExistence(timeout: Self.timeout),
            "and the editor webview loads — a missing bundle fails here")
    }

    // qa: IOS-18
    /// Leaving the app mid-title keeps the title, though focus never left the field.
    func testATitleTypedJustBeforeLeavingTheAppIsKept() {
        quickAdd("Trip notes today")
        assertRowExists("Trip notes")
        app.staticTexts["Trip notes"].firstMatch.tap()
        let title = textInput("Title")
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))
        title.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        title.typeText(" for Lisbon")
        XCTAssertEqual(title.value as? String, "Trip notes for Lisbon")

        XCUIDevice.shared.press(.home)
        app.terminate()
        app.launch()

        // Relaunching may land back on the page, where the title is a field's value, or on the list.
        let kept = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@ OR value == %@", "Trip notes for Lisbon", "Trip notes for Lisbon"))
            .firstMatch
        XCTAssertTrue(kept.waitForExistence(timeout: Self.timeout), "the edit was saved on the way out")
    }

    // qa: IOS-65
    func testTheHeaderHidesInTheContentAndTheBarTitleBringsItBack() {
        quickAdd("Trip notes today")
        assertRowExists("Trip notes")
        app.staticTexts["Trip notes"].firstMatch.tap()
        let title = textInput("Title")
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))
        let document = app.webViews.firstMatch
        XCTAssertTrue(document.waitForExistence(timeout: Self.timeout))

        document.tap()
        app.typeText(String(repeating: "Day\n", count: 40))
        XCTAssertTrue(waitForDisappearance(of: title), "the content taking the keyboard gives the header's height back")
        app.buttons["Hide keyboard"].tap()
        XCTAssertTrue(title.waitForExistence(timeout: 5), "and letting it go brings the header back")

        // Reading down the page and back up first must not keep the header on screen.
        document.swipeUp()
        document.swipeDown()
        document.tap()
        XCTAssertTrue(waitForDisappearance(of: title), "writing again after a scroll hides it again")

        app.navigationBars.buttons["Trip notes"].tap()
        XCTAssertTrue(title.waitForExistence(timeout: 5), "tapping the bar's title brings it back")
        XCTAssertTrue(
            (title.value(forKey: "hasKeyboardFocus") as? Bool) ?? false, "with the title taking the typing")

        document.tap()
        XCTAssertTrue(waitForDisappearance(of: title), "going back to the content hides it again")
    }

    func testALongTitleInTheBarStaysOnScreenWhileTheContentIsEdited() {
        let longTitle = "Plan the kitchen renovation budget with quotes from three builders and the bank"
        quickAdd("\(longTitle) today")
        assertRowExists(longTitle)
        app.staticTexts[longTitle].firstMatch.tap()
        let title = textInput("Title")
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))

        app.webViews.firstMatch.tap()
        XCTAssertTrue(waitForDisappearance(of: title))

        let bar = app.navigationBars.firstMatch
        let barTitle = bar.buttons[longTitle]
        XCTAssertTrue(barTitle.waitForExistence(timeout: 5))
        let back = bar.buttons["Back"]
        let timer = bar.buttons["Start timing this page"]
        XCTAssertTrue(barTitle.frame.minX >= back.frame.maxX, "the bar's title is cut short, clear of Back")
        XCTAssertTrue(barTitle.frame.maxX <= timer.frame.minX, "and clear of the buttons on the right")

        timer.tap()
        let stop = bar.buttons["Stop timing"]
        XCTAssertTrue(stop.waitForExistence(timeout: 5))
        let elapsed = bar.staticTexts.allElementsBoundByIndex.filter { $0.label != longTitle }
        let rightEdge = elapsed.map(\.frame.minX).reduce(stop.frame.minX, min)
        XCTAssertTrue(barTitle.frame.maxX <= rightEdge, "a running focus timer stays clear of it too")

        // A running session outlives the app and would reopen this page on the next test's launch.
        stop.tap()
        let notice = app.alerts["Focus"]
        XCTAssertTrue(notice.waitForExistence(timeout: 5))
        notice.buttons["OK"].tap()
    }

    // qa: IOS-69
    func testAFocusSessionHidesTheHeaderUntilItStops() {
        quickAdd("Essay draft today")
        assertRowExists("Essay draft")
        app.staticTexts["Essay draft"].firstMatch.tap()
        let title = textInput("Title")
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))

        app.buttons["Start timing this page"].tap()
        XCTAssertTrue(waitForDisappearance(of: title), "starting focus gives the header's height back")

        app.buttons["Stop timing"].tap()
        let notice = app.alerts["Focus"]
        XCTAssertTrue(notice.waitForExistence(timeout: 5), "stopping says what was kept")
        notice.buttons["OK"].tap()
        XCTAssertTrue(title.waitForExistence(timeout: 5), "stopping brings it back")

        app.buttons["Start timing this page"].tap()
        XCTAssertTrue(waitForDisappearance(of: title))
        app.navigationBars.buttons["Essay draft"].tap()
        XCTAssertTrue(title.waitForExistence(timeout: 5), "tapping the bar's title brings it back mid-session")
    }

    // qa: IOS-12:2
    /// The desktop's signature move on a phone: lift a page, drop it on an hour of today.
    /// One press, two outcomes: still opens the menu, moving carries the page (the drag tests below).
    func testHoldingARowStillOpensItsMenu() {
        quickAdd("Plan the offsite today")
        let title = app.staticTexts["Plan the offsite"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))

        holdForMenu(title, duration: 1.2)

        XCTAssertTrue(app.buttons["Tomorrow"].waitForExistence(timeout: 5), "the page menu is open")
        XCTAssertFalse(app.buttons["Undo"].exists, "and nothing was moved")
    }

    // qa: IOS-12:2
    func testDraggingAPageOntoTheDayGivesItATime() {
        tickTheWelcomePageOffToday()
        quickAdd("Plan the offsite today")
        let title = app.staticTexts["Plan the offsite"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))

        XCTAssertFalse(app.buttons["Day peek"].exists, "Today is already the schedule, so the day rests out of sight")

        // Where the day has risen to by the time the finger arrives: it opens to six hours on lift.
        let window = app.windows.firstMatch.frame
        let playedBefore = playedFeedback()
        TouchPath(stops: [
            .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2),
            besideTheMenu(of: title),
            .init(point: CGPoint(x: window.width * 0.6, y: window.height * 0.8), hold: 0.8),
        ]).perform()

        XCTAssertTrue(
            app.buttons["Undo"].waitForExistence(timeout: 5), "the drop schedules the page and offers it back")
        XCTAssertEqual(playedFeedback(), playedBefore + ["success"], "and is felt once")
        XCTAssertFalse(app.staticTexts["Drop on an hour"].exists, "and the day settles back")
    }

    // qa: IOS-85
    func testDroppingATimedPageOnTheDaysAllDayRowMakesItAllDayToday() {
        showView("Inbox")
        quickAdd("Call the bank today at 11:59pm")
        let title = app.collectionViews.staticTexts["Call the bank"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))
        let peek = app.buttons["Day peek"].firstMatch
        XCTAssertTrue(peek.waitForExistence(timeout: Self.timeout))
        XCTAssertFalse(app.descendants(matching: .any)["All day today"].exists, "the row waits for a lift")

        // The day is pinned to the bottom, so a lift moves its header up by the three added hours and the row.
        let addedHours: CGFloat = 3 * 40
        let allDayRow: CGFloat = 36
        let rowY = peek.frame.maxY - addedHours - allDayRow / 2
        TouchPath(stops: [
            .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2),
            besideTheMenu(of: title),
            .init(point: CGPoint(x: peek.frame.midX, y: rowY), hold: 0.8),
        ]).perform()

        XCTAssertTrue(
            app.staticTexts["“Call the bank” moved to Today"].waitForExistence(timeout: 5),
            "the drop makes the page all-day today, where an hour would have named its time")
        XCTAssertFalse(app.descendants(matching: .any)["All day today"].exists, "and the day settles back")
    }

    // qa: IOS-141:2
    func testHoldingABlockInUpNextOpensTheMenuItHasOnTheCalendar() {
        showView("Inbox")
        quickAdd("Call the bank today at \(soon)")
        allowNotificationsIfAsked()

        let playedBefore = playedFeedback()
        holdForMenu(upNextBlock("Call the bank"))
        XCTAssertTrue(app.buttons["Priority"].firstMatch.waitForExistence(timeout: 5), "a one-off block has the page's menu")
        XCTAssertEqual(playedFeedback(), playedBefore, "and the hold moved nothing")
        XCTAssertTrue(tapInMenu(app.buttons["Complete"].firstMatch))
        wait(until: { self.pageColumn("status", titled: "Call the bank") == "done" })
    }

    // qa: IOS-141:2
    func testHoldingARepeatingBlockInUpNextOffersThisDatesOwnVerbs() {
        showView("Inbox")
        quickAdd("Standup every day at \(soon)")
        allowNotificationsIfAsked()
        let block = upNextBlock("Standup")
        let firstDay = scheduledStart(titled: "Standup")

        holdForMenu(block)
        XCTAssertTrue(app.buttons["Move…"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Delete this date"].firstMatch.exists)
        XCTAssertTrue(tapInMenu(app.buttons["Complete this one"].firstMatch))
        wait(until: { self.scheduledStart(titled: "Standup") != firstDay })
    }

    /// A time later today that Up next has on screen, which shows three hours from this one.
    private var soon: String {
        let hour = Calendar.current.component(.hour, from: Date())
        let isLate = hour >= 22
        if isLate { return "11:30pm" }

        let next = hour + 1
        return next < 12 ? "\(next)am" : next == 12 ? "12pm" : "\(next - 12)pm"
    }

    private func upNextBlock(_ title: String) -> XCUIElement {
        let block = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", title)).firstMatch
        XCTAssertTrue(block.waitForExistence(timeout: Self.timeout), "Up next draws \(title)")
        return block
    }

    /// The menu a hold opens fills the space under the row's left side, and a finger that slides into
    /// it picks a menu item instead of carrying the page. Stepping to the row's right end clears it.
    private func besideTheMenu(of title: XCUIElement) -> TouchPath.Stop {
        .init(point: CGPoint(x: app.windows.firstMatch.frame.width * 0.85, y: title.frame.midY), hold: 0.3)
    }

    // qa: IOS-14
    /// Hold empty grid until a block appears, then draw it out: quick add opens holding the range.
    func testDraggingOutABlockOnTheCalendarOpensQuickAddWithThatRange() {
        app.buttons["Calendar"].firstMatch.tap()
        let grid = app.scrollViews.firstMatch
        XCTAssertTrue(grid.waitForExistence(timeout: Self.timeout))

        let press = grid.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.25))
        press.press(
            forDuration: 1.0, thenDragTo: press.withOffset(CGVector(dx: 0, dy: grid.frame.height * 0.3)),
            withVelocity: .slow, thenHoldForDuration: 0.3)

        let when = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'When:' AND label CONTAINS '–'")).firstMatch
        XCTAssertTrue(when.waitForExistence(timeout: 5), "quick add opens on the drawn start and end")
    }

    // qa: IOS-26
    func testThePageMenuCompletesAnOpenPageAndReopensAFinishedOne() {
        showView("Inbox")
        quickAdd("Water the fern")
        let title = app.collectionViews.staticTexts["Water the fern"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))

        holdForMenu(title)
        let complete = app.buttons["Complete"].firstMatch
        XCTAssertTrue(complete.waitForExistence(timeout: 5), "an open page's menu offers Complete")
        XCTAssertFalse(app.buttons["Reopen"].exists, "and not Reopen")
        tapInMenu(complete)
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: title)
        wait(for: [gone], timeout: 5)

        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Completed'")).firstMatch.tap()
        XCTAssertTrue(title.waitForExistence(timeout: 5), "it's listed under Completed")
        holdForMenu(title)
        XCTAssertTrue(app.buttons["Reopen"].firstMatch.waitForExistence(timeout: 5), "a finished page's menu offers Reopen")
    }

    // qa: IOS-55
    func testOnlyACalendarOfSeveralDaysHeadsItsColumns() {
        let calendar = app.buttons["Calendar"].firstMatch
        XCTAssertTrue(calendar.waitForExistence(timeout: Self.timeout))
        calendar.tap()
        let todayHeader = Date().formatted(.dateTime.weekday(.wide).month(.wide).day())
        let header = app.descendants(matching: .any).matching(
            NSPredicate(format: "label == %@", todayHeader)
        ).firstMatch
        XCTAssertTrue(app.otherElements["Week"].waitForExistence(timeout: Self.timeout))
        XCTAssertFalse(header.exists, "one day needs no column header; the week strip names it")

        let title = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch
        title.tap()
        app.buttons["Three days"].firstMatch.tap()

        XCTAssertTrue(header.waitForExistence(timeout: Self.timeout), "three days head each column with its day")
    }

    // qa: IOS-97
    func testTheBarsAddIn3DaysLandsOnTodayWhileTodayIsAColumn() {
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].waitForExistence(timeout: Self.timeout))
        app.buttons["Previous"].firstMatch.tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch.tap()
        app.buttons["Three days"].firstMatch.tap()

        quickAdd("Water the plants")

        let today = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        let expected = String(format: "%04d-%02d-%02d", today.year!, today.month!, today.day!)
        let isScheduled = NSPredicate { _, _ in self.scheduledStart(titled: "Water the plants") != nil }
        expectation(for: isScheduled, evaluatedWith: nil)
        waitForExpectations(timeout: Self.timeout)
        XCTAssertEqual(scheduledStart(titled: "Water the plants"), expected, "today, the second column, not yesterday")
    }

    // qa: IOS-98
    func testTickingALaterPastDateOfARepeatAsksTheMacsQuestion() {
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].waitForExistence(timeout: Self.timeout))
        app.buttons["Previous"].firstMatch.tap()
        app.buttons["Previous"].firstMatch.tap()
        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.waitForExistence(timeout: Self.timeout))
        input.tap()
        input.typeText("Standup")
        app.buttons["Repeat: Does not repeat"].firstMatch.tap()
        app.buttons["Every day"].firstMatch.tap()
        app.buttons["Add"].firstMatch.tap()
        allowNotificationsIfAsked()
        app.buttons["Next"].firstMatch.tap()

        let blocks = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Standup'"))
        XCTAssertTrue(blocks.firstMatch.waitForExistence(timeout: Self.timeout), "yesterday's date of the series")
        let block = blocks.allElementsBoundByIndex.first(where: \.isHittable) ?? blocks.firstMatch
        holdForMenu(block)
        let complete = app.buttons["Complete this one"].firstMatch
        XCTAssertTrue(complete.waitForExistence(timeout: Self.timeout))
        XCTAssertTrue(complete.isEnabled, "a later date before today can be ticked")
        tapInMenu(complete)

        let justThisOne = app.buttons["Just this one"].firstMatch
        XCTAssertTrue(justThisOne.waitForExistence(timeout: 5), "the earlier open day makes it ask")
        XCTAssertTrue(app.buttons["This and everything before today"].exists)
        let title = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Mark “Standup” done for'")).firstMatch
        XCTAssertTrue(title.exists, "the Mac's title, naming the day")
        justThisOne.tap()

        XCTAssertTrue(waitForDisappearance(of: justThisOne))
    }

    // qa: IOS-101
    func testADayTappedInMonthHasOneTapBackToMonth() {
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].waitForExistence(timeout: Self.timeout))
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch.tap()
        app.buttons["Month"].firstMatch.tap()

        let todayLabel = Date().formatted(.dateTime.weekday(.wide).month(.wide).day()) + ", today"
        let todayCell = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", todayLabel)).firstMatch
        XCTAssertTrue(todayCell.waitForExistence(timeout: Self.timeout))
        let back = app.buttons["Back to Month"].firstMatch
        XCTAssertFalse(back.exists, "Month itself has nowhere to go back to")
        todayCell.tap()

        let monthTitle = app.buttons["Visible days, " + Date().formatted(.dateTime.month(.wide))].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: Self.timeout), "the day opened from Month offers the way back")
        XCTAssertFalse(monthTitle.exists)
        back.tap()

        XCTAssertTrue(monthTitle.waitForExistence(timeout: Self.timeout), "one tap returns to the month")
        XCTAssertFalse(back.exists)
    }

    // qa: IOS-102
    func testMonthMarksTheDayTheBarsAddLandsOn() {
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].waitForExistence(timeout: Self.timeout))
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch.tap()
        app.buttons["Month"].firstMatch.tap()
        app.buttons["Next"].firstMatch.tap()

        let target = Calendar.current.date(byAdding: .month, value: 1, to: Date())!
        let targetLabel = target.formatted(.dateTime.weekday(.wide).month(.wide).day())
        let targetCell = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", targetLabel)).firstMatch
        XCTAssertTrue(targetCell.waitForExistence(timeout: Self.timeout))
        XCTAssertTrue(targetCell.isSelected, "the day the arrow moved to is the one marked")

        quickAdd("Book the dentist")

        let parts = Calendar.current.dateComponents([.year, .month, .day], from: target)
        let expected = String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
        let isScheduled = NSPredicate { _, _ in self.scheduledStart(titled: "Book the dentist") != nil }
        expectation(for: isScheduled, evaluatedWith: nil)
        waitForExpectations(timeout: Self.timeout)
        XCTAssertEqual(scheduledStart(titled: "Book the dentist"), expected, "the + adds on the marked day")
    }

    // qa: IOS-27
    func testTheWeekStripMarksTheDayItMovedTo() {
        app.buttons["Calendar"].firstMatch.tap()
        let week = app.otherElements["Week"]
        XCTAssertTrue(week.waitForExistence(timeout: Self.timeout))
        let today = week.buttons.matching(NSPredicate(format: "label CONTAINS ', today'")).firstMatch
        XCTAssertTrue(today.isSelected, "the day view opens on today")

        let other = week.buttons.matching(NSPredicate(format: "NOT (label CONTAINS ', today')")).firstMatch
        other.tap()
        XCTAssertTrue(other.isSelected, "the tapped day is the one marked")
        XCTAssertFalse(today.isSelected, "and today no longer is")
    }

    // qa: IOS-66
    func testTappingCalendarAgainGoesBackToToday() {
        let calendar = app.buttons["Calendar"].firstMatch
        calendar.tap()
        let week = app.otherElements["Week"]
        XCTAssertTrue(week.waitForExistence(timeout: Self.timeout))
        let today = week.buttons.matching(NSPredicate(format: "label CONTAINS ', today'")).firstMatch
        let other = week.buttons.matching(NSPredicate(format: "NOT (label CONTAINS ', today')")).firstMatch
        other.tap()
        XCTAssertTrue(other.isSelected)

        calendar.tap()

        let isBackOnToday = NSPredicate(format: "isSelected == true")
        expectation(for: isBackOnToday, evaluatedWith: today)
        waitForExpectations(timeout: Self.timeout)
        XCTAssertFalse(other.isSelected, "the day it was on no longer is")
    }

    // qa: IOS-24
    func testTappingABlockOpensItsPage() throws {
        // An hour from now, kept inside the hours the grid draws: a block wholly in the folded early
        // or late hours is counted by its band rather than drawn, as on the Mac.
        let hour = min(max(Calendar.current.component(.hour, from: Date()) + 1, 7), 21)
        let clock = "\(hour % 12 == 0 ? 12 : hour % 12)\(hour < 12 ? "am" : "pm")"
        quickAdd("Dentist today at \(clock) for 30m")
        assertRowExists("Dentist")
        app.buttons["Calendar"].firstMatch.tap()

        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        XCTAssertTrue(block.waitForExistence(timeout: Self.timeout), "the page is on the calendar")
        block.tap()
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: Self.timeout), "one tap opens the page")
    }

    // qa: IOS-143
    func testAListRowAndACalendarBlockFollowA24HourClock() {
        app.terminate()
        app.launchArguments += ["-AppleICUForce24HourTime", "<true/>"]
        app.launch()
        quickAdd("Late swim today at 9pm")
        allowNotificationsIfAsked()

        let time = NSPredicate(format: "label CONTAINS '21:00'")
        XCTAssertTrue(
            app.collectionViews.descendants(matching: .any).matching(time).firstMatch.waitForExistence(timeout: Self.timeout),
            "the row says 21:00")

        app.buttons["Calendar"].firstMatch.tap()
        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Late swim'")).firstMatch
        XCTAssertTrue(block.waitForExistence(timeout: Self.timeout))
        XCTAssertTrue(time.evaluate(with: block), "and so does its block: \(block.label)")
        XCTAssertEqual(
            app.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES '.*[0-9] ?([ap]m|[AP]M).*'")).count, 0,
            "with no 12-hour time left on the screen")
    }

    // qa: IOS-28
    func testTheCalendarButtonOpensOnTodayAtTheHourBeforeNow() throws {
        try XCTSkipIf(Calendar.current.component(.hour, from: Date()) >= 15, "late in the day the grid opens near the evening anyway")
        quickAdd("Late swim today at 9pm")
        assertRowExists("Late swim")
        app.buttons["Calendar"].firstMatch.tap()

        let grid = app.scrollViews.firstMatch
        XCTAssertTrue(grid.waitForExistence(timeout: Self.timeout))
        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Late swim'")).firstMatch
        for _ in 0..<6 where !block.isHittable { grid.swipeUp(velocity: .fast) }
        XCTAssertTrue(block.isHittable, "scrolled down to the evening")
        app.buttons["Next"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Today"].firstMatch.isEnabled, "and moved off today")

        // Scrolling down folded the bar.
        app.buttons["Show the bar"].firstMatch.tap()
        app.buttons["List"].firstMatch.tap()
        assertRowExists("Late swim")
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(block.waitForExistence(timeout: Self.timeout), "back on today")
        XCTAssertFalse(app.buttons["Today"].firstMatch.isEnabled, "with today on screen")
        XCTAssertFalse(block.isHittable, "at the hour before now rather than in the evening")
    }

    // qa: IOS-76
    func testPagingTheCalendarKeepsTheHoursOnScreen() throws {
        try XCTSkipIf(Calendar.current.component(.hour, from: Date()) >= 15, "late in the day the grid opens near the evening anyway")
        // The week strip shows the week of the day on screen, so the second evening is on the
        // neighbour that shares today's week: tomorrow, or yesterday when today ends the week.
        let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: Date())!
        let forward = Calendar.current.isDate(tomorrow, equalTo: Date(), toGranularity: .weekOfYear)
        let step = app.buttons[forward ? "Next" : "Previous"].firstMatch
        quickAdd("Late swim today at 9pm")
        quickAdd("Late run \(forward ? "tomorrow" : "yesterday") at 9pm")
        app.buttons["Calendar"].firstMatch.tap()

        let grid = app.scrollViews.firstMatch
        XCTAssertTrue(grid.waitForExistence(timeout: Self.timeout))
        let swim = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Late swim'")).firstMatch
        XCTAssertTrue(swim.waitForExistence(timeout: Self.timeout))
        XCTAssertFalse(swim.isHittable, "the grid opens away from the evening")
        for _ in 0..<6 where !swim.isHittable { grid.swipeUp(velocity: .fast) }
        XCTAssertTrue(swim.isHittable, "scrolled down to the evening")

        step.tap()
        let run = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Late run'")).firstMatch
        XCTAssertTrue(run.waitForExistence(timeout: Self.timeout), "the neighbouring day is on screen")
        XCTAssertTrue(run.isHittable, "still in the evening")

        if forward { grid.swipeRight() } else { grid.swipeLeft() }
        XCTAssertTrue(swim.waitForExistence(timeout: Self.timeout), "a swipe goes back to today")
        XCTAssertTrue(swim.isHittable, "still in the evening after a swipe")

        step.tap()
        XCTAssertTrue(run.waitForExistence(timeout: Self.timeout))
        app.otherElements["Week"].buttons.matching(NSPredicate(format: "label CONTAINS ', today'")).firstMatch.tap()
        XCTAssertTrue(swim.waitForExistence(timeout: Self.timeout), "the week strip goes back to today")
        XCTAssertTrue(swim.isHittable, "still in the evening after picking a day")
    }

    // qa: IOS-16:2
    /// A left swipe offers the likeliest day, When and Folder.
    func testARowSwipesLeftToADayWhenOrAFolder() {
        showView("Inbox")
        quickAdd("Book the car in")
        assertRowExists("Book the car in")
        row(titled: "Book the car in").swipeLeft()
        XCTAssertTrue(app.buttons["Today"].waitForExistence(timeout: 5), "the likeliest day")
        XCTAssertTrue(app.buttons["When"].exists, "any other day")
        app.buttons["Folder"].firstMatch.tap()
        XCTAssertTrue(
            app.navigationBars["Move to folder"].waitForExistence(timeout: 5), "and the folder, in a sheet")
    }

    // qa: IOS-16:2
    func testAFinishedRowSwipesLeftToADayAsAnOpenOneDoes() {
        showView("Inbox")
        quickAdd("Renew the passport")
        assertRowExists("Renew the passport")
        app.buttons["Mark as done"].firstMatch.tap()
        let completed = app.buttons["Completed (1)"]
        XCTAssertTrue(completed.waitForExistence(timeout: Self.timeout))
        completed.tap()
        assertRowExists("Renew the passport")

        row(titled: "Renew the passport").swipeLeft()

        XCTAssertTrue(app.buttons["When"].waitForExistence(timeout: 5), "a finished page still moves to a day")
    }

    // qa: IOS-80
    func testTappingARowsDateOffersDaysToMoveThePageTo() {
        showView("Inbox")
        quickAdd("Water the plants today")
        assertRowExists("Water the plants")
        let date = app.buttons["When: Today"].firstMatch
        XCTAssertTrue(date.waitForExistence(timeout: Self.timeout), "the row's date is a control")
        date.tap()

        XCTAssertTrue(app.buttons["Next week"].waitForExistence(timeout: 5), "the date offers days")
        XCTAssertTrue(app.buttons["Pick a date…"].exists, "and any other day")
        app.buttons["Tomorrow"].firstMatch.tap()

        XCTAssertTrue(app.buttons["When: Tomorrow"].waitForExistence(timeout: 5), "the page moves to the day picked")
        XCTAssertFalse(app.navigationBars["Water the plants"].exists, "without opening the page")
    }

    // qa: IOS-105
    func testNoDateOnARepeatingPageEndsTheRepeatAndUndoBringsItBack() {
        showView("Inbox")
        quickAdd("Stretch every day")
        assertRowExists("Stretch")
        let date = app.buttons["When: Today"].firstMatch
        XCTAssertTrue(date.waitForExistence(timeout: Self.timeout), "the repeating page is on today")
        date.tap()

        let noDate = app.buttons["No date"].firstMatch
        XCTAssertTrue(noDate.waitForExistence(timeout: 5), "a repeating page offers No date")
        noDate.tap()

        XCTAssertTrue(waitForDisappearance(of: date), "the page has no date")
        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.waitForExistence(timeout: 5), "and the notice offers the repeat back")
        undo.tap()

        XCTAssertTrue(app.buttons["When: Today"].firstMatch.waitForExistence(timeout: Self.timeout), "Undo gives the date back")
    }

    // qa: IOS-129
    func testNoDateOffersAPagesDateBack() {
        showView("Inbox")
        quickAdd("Water the plants today at 11:30pm")
        assertRowExists("Water the plants")
        allowNotificationsIfAsked()
        let before = scheduledStart(titled: "Water the plants")
        XCTAssertNotNil(before)

        row(titled: "Water the plants").buttons.matching(NSPredicate(format: "label BEGINSWITH 'When: '")).firstMatch.tap()
        let noDate = app.buttons["No date"].firstMatch
        XCTAssertTrue(noDate.waitForExistence(timeout: 5))
        noDate.tap()

        XCTAssertTrue(app.staticTexts["“Water the plants” no longer has a date"].waitForExistence(timeout: 5))
        XCTAssertNil(scheduledStart(titled: "Water the plants"))
        app.buttons["Undo"].firstMatch.tap()
        wait(until: { self.scheduledStart(titled: "Water the plants") == before })
    }

    // qa: IOS-125
    func testAChangeFromAnOpenPagesMenuIsUndoneOnThePage() {
        showView("Inbox")
        quickAdd("Water the plants today")
        assertRowExists("Water the plants")
        app.collectionViews.staticTexts["Water the plants"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout))
        let before = scheduledStart(titled: "Water the plants")

        app.buttons["Page options"].firstMatch.tap()
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.waitForExistence(timeout: 5))
        tomorrow.tap()

        let undo = app.buttons["Undo"]
        XCTAssertTrue(undo.firstMatch.waitForExistence(timeout: 5), "the page offers the change back")
        XCTAssertEqual(app.buttons.matching(identifier: "Undo").count, 1, "and only the page does")
        XCTAssertTrue(undo.firstMatch.isHittable, "where it can be tapped")
        XCTAssertNotEqual(scheduledStart(titled: "Water the plants"), before)
        undo.firstMatch.tap()

        let isBack = NSPredicate { _, _ in self.scheduledStart(titled: "Water the plants") == before }
        wait(for: [expectation(for: isBack, evaluatedWith: nil)], timeout: 5)
        XCTAssertTrue(textInput("Title").exists, "without leaving the page")
    }

    // qa: IOS-126
    func testAtTheLargestTextUndoSitsUnderTheWholeNotice() {
        relaunchAtTheLargestText()
        let title = "Return the library book and the two films"
        deleteFromTheInbox(title)

        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.waitForExistence(timeout: 5))
        let message = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ AND label != %@", title, title)).firstMatch
        XCTAssertTrue(message.exists)
        XCTAssertGreaterThanOrEqual(undo.frame.minY, message.frame.maxY, "Undo is under the message")
        XCTAssertGreaterThan(message.frame.height, undo.frame.height * 3, "which runs past two lines")
        XCTAssertTrue(undo.isHittable)
    }

    // qa: IOS-127
    func testTheNoticeLeavesByItselfUnlessAScreenReaderOrSwitchNeedsItToWait() {
        let pastTheCountdown: TimeInterval = 12
        let undo = app.buttons["Undo"].firstMatch

        deleteFromTheInbox("Alpha errand")
        XCTAssertTrue(undo.waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["Close"].exists, "a notice that leaves needs no way to close it")
        Thread.sleep(forTimeInterval: pastTheCountdown)
        XCTAssertFalse(undo.exists, "the notice leaves by itself")

        app.terminate()
        app.launchEnvironment["PIKOS_NOTICE_WAITS"] = "1"
        app.launch()
        deleteFromTheInbox("Beta errand")
        XCTAssertTrue(undo.waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: pastTheCountdown)
        XCTAssertTrue(undo.exists, "the notice waits to be used")

        app.buttons["Close"].firstMatch.tap()
        XCTAssertTrue(waitForDisappearance(of: undo), "or closed")
    }

    private func deleteFromTheInbox(_ title: String) {
        showView("Inbox")
        quickAdd(title)
        assertRowExists(title)
        row(titled: title).swipeLeft()
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.waitForExistence(timeout: 5))
        delete.tap()
    }

    func testAnUndatedPagesHeaderOffersADate() {
        showView("Inbox")
        quickAdd("Sort the receipts")
        assertRowExists("Sort the receipts")
        app.collectionViews.staticTexts["Sort the receipts"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout))

        let schedule = app.buttons["Set schedule"].firstMatch
        XCTAssertTrue(schedule.waitForExistence(timeout: Self.timeout), "a page with no date can be given one")
        schedule.tap()
        app.buttons["Tomorrow"].firstMatch.tap()

        XCTAssertTrue(waitForDisappearance(of: schedule), "the page now has a date")
        let reminders = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reminders:'")).firstMatch
        XCTAssertTrue(reminders.waitForExistence(timeout: Self.timeout), "and the header shows what a dated page does")
    }

    // qa: IOS-87
    func testAPageWithNoTagsShowsOnlyTheTagIcon() {
        showView("Inbox")
        quickAdd("Pack the lunch")
        assertRowExists("Pack the lunch")
        app.collectionViews.staticTexts["Pack the lunch"].firstMatch.tap()

        let tags = app.buttons["Add tags"].firstMatch
        XCTAssertTrue(tags.waitForExistence(timeout: Self.timeout), "the tags button is still there to tap")
        XCTAssertLessThan(tags.frame.width, tags.frame.height,"and it is the icon alone, with no words beside it")
    }

    // qa: IOS-67
    /// Delete ends the left swipe and goes to the trash with Undo.
    func testARowSwipesLeftToDeleteWithUndo() {
        showView("Inbox")
        quickAdd("Return the library book")
        assertRowExists("Return the library book")
        row(titled: "Return the library book").swipeLeft()
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.waitForExistence(timeout: 5))
        delete.tap()

        XCTAssertTrue(app.buttons["Undo"].waitForExistence(timeout: 5), "the delete offers itself back")
        XCTAssertTrue(waitForDisappearance(of: row(titled: "Return the library book")), "and it leaves the Inbox")
    }

    // qa: IOS-17
    /// Deleting a series asks this date or all of them; deleting one keeps the series.
    func testDeletingARepeatingPageAsksAndCanDeleteJustOneDate() {
        showView("Upcoming")
        quickAdd("Standup every day at 9am")
        allowNotificationsIfAsked()
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))
        holdForMenu(title)
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.waitForExistence(timeout: Self.timeout))
        tapInMenu(delete)

        let thisDate = app.buttons["Delete This Date"].firstMatch
        XCTAssertTrue(thisDate.waitForExistence(timeout: 5), "a series asks before it goes")
        XCTAssertTrue(app.buttons["Delete All Dates"].exists)
        thisDate.tap()
        XCTAssertTrue(app.buttons["Undo"].waitForExistence(timeout: 5), "the one date offers itself back")
        XCTAssertTrue(app.collectionViews.staticTexts["Standup"].firstMatch.exists, "and the series is still there")
    }

    // qa: IOS-86:3
    func testARepeatingPageSentToTomorrowMovesJustThatDate() {
        showView("Upcoming")
        quickAdd("Standup every day at 9am")
        allowNotificationsIfAsked()
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))
        holdForMenu(title)
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.waitForExistence(timeout: Self.timeout), "a repeating page can be sent to a day")
        tapInMenu(tomorrow)
        let thisDate = app.buttons["This Date"].firstMatch
        XCTAssertTrue(thisDate.waitForExistence(timeout: 5), "a series asks before it moves")
        XCTAssertTrue(app.buttons["All Dates"].exists)
        XCTAssertFalse(
            app.buttons["This and Following"].exists, "the series' first date has nothing before it to keep")
        thisDate.tap()

        let moved = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "moved to Tomorrow")).firstMatch
        XCTAssertTrue(moved.waitForExistence(timeout: 5), "the notice says one date moved")
        let standups = app.collectionViews.staticTexts.matching(identifier: "Standup")
        let twoRows = XCTNSPredicateExpectation(predicate: NSPredicate(format: "count == 2"), object: standups)
        XCTAssertEqual(
            XCTWaiter.wait(for: [twoRows], timeout: 5), .completed,
            "the moved date is a page of its own beside the series, which goes on")
    }

    // qa: IOS-103
    func testALaterDateSentBackToTomorrowWithThisAndFollowingSplitsTheSeries() {
        showView("Upcoming")
        quickAdd("Standup every day at 9am")
        allowNotificationsIfAsked()
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))
        for _ in 0..<2 {
            holdForMenu(title)
            let complete = app.buttons["Complete"].firstMatch
            XCTAssertTrue(complete.waitForExistence(timeout: Self.timeout))
            tapInMenu(complete)
            XCTAssertTrue(waitForDisappearance(of: complete))
        }

        holdForMenu(title)
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.waitForExistence(timeout: Self.timeout))
        tapInMenu(tomorrow)
        let following = app.buttons["This and Following"].firstMatch
        XCTAssertTrue(following.waitForExistence(timeout: 5), "a date after the first can split the series there")
        XCTAssertTrue(app.buttons["This Date"].exists)
        XCTAssertTrue(app.buttons["All Dates"].exists)
        following.tap()

        XCTAssertTrue(
            app.staticTexts["“Standup” moved from this date on"].waitForExistence(timeout: 5),
            "the notice says the rest of the series moved")
        XCTAssertEqual(
            pageColumn(
                "(SELECT COUNT(*) FROM page_recurrence_rules r JOIN pages p ON p.id = r.page_id WHERE p.title = pages.title)",
                titled: "Standup"),
            "2", "the series is two now: the dates kept, and a copy repeating from tomorrow")
    }

    // qa: IOS-86:3
    func testARepeatingPageSentToTomorrowWithAllDatesMovesTheSeries() {
        showView("Upcoming")
        quickAdd("Standup every day at 9am")
        allowNotificationsIfAsked()
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))
        holdForMenu(title)
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.waitForExistence(timeout: Self.timeout))
        tapInMenu(tomorrow)
        let allDates = app.buttons["All Dates"].firstMatch
        XCTAssertTrue(allDates.waitForExistence(timeout: 5), "a series asks before it moves")
        allDates.tap()

        XCTAssertTrue(
            app.staticTexts["Every date of “Standup” moved"].waitForExistence(timeout: 5),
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
        showView("Upcoming")
        quickAdd("Standup every day at 9am")
        allowNotificationsIfAsked()
        let title = app.collectionViews.staticTexts["Standup"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))
        holdForMenu(title)
        let when = app.buttons["When"].firstMatch
        XCTAssertTrue(when.waitForExistence(timeout: Self.timeout))
        tapInMenu(when)
        app.buttons["Pick a date…"].firstMatch.tap()
        let nextWeek = app.buttons["Next week"].firstMatch
        XCTAssertTrue(nextWeek.waitForExistence(timeout: 5))
        nextWeek.tap()

        let thisDate = app.buttons["This Date"].firstMatch
        XCTAssertTrue(thisDate.waitForExistence(timeout: 5), "the question follows the sheet rather than being lost with it")
        thisDate.tap()
        let moved = app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "This date of “Standup” moved")).firstMatch
        XCTAssertTrue(moved.waitForExistence(timeout: 5), "and the one date moves")
    }

    func testTheDaySitsUnderEveryListButTheTwoThatAreTheSchedule() {
        showView("Inbox")
        XCTAssertTrue(app.buttons["Day peek"].waitForExistence(timeout: Self.timeout), "under the Inbox")
        showView("Upcoming")
        XCTAssertTrue(waitForDisappearance(of: app.buttons["Day peek"]), "and not under Upcoming")
    }

    // qa: IOS-13
    /// A drag that ends anywhere but the day must not leave the day waiting for a drop.
    func testALiftedPageLetGoOverTheListLeavesTheDayAsItWas() {
        tickTheWelcomePageOffToday()
        quickAdd("Plan the offsite today")
        let title = app.staticTexts["Plan the offsite"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))

        let window = app.windows.firstMatch.frame
        TouchPath(stops: [
            .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2),
            besideTheMenu(of: title),
            .init(point: CGPoint(x: window.width * 0.6, y: window.height * 0.8), hold: 0.6),
            .init(point: CGPoint(x: window.width * 0.5, y: window.height * 0.35), hold: 0.5),
        ]).perform()

        XCTAssertTrue(
            waitForDisappearance(of: app.staticTexts["Drop on an hour"]), "the day stops waiting for a drop")
        XCTAssertFalse(app.buttons["Undo"].exists, "and nothing was scheduled")
        XCTAssertFalse(app.buttons["Tomorrow"].exists, "a drag, not a hold that opened the menu")
    }

    private func openRepeat(_ title: String) {
        holdForMenu(app.collectionViews.staticTexts[title].firstMatch)
        let repeatItem = app.buttons["Repeat…"].firstMatch
        XCTAssertTrue(repeatItem.waitForExistence(timeout: Self.timeout))
        tapInMenu(repeatItem)
    }

    /// Hold the app's icon on the home screen and tap one of the items it offers.
    private func chooseQuickAction(_ name: String) {
        XCUIDevice.shared.press(.home)
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let icon = springboard.icons["Pikos Dev"].firstMatch
        XCTAssertTrue(icon.waitForExistence(timeout: Self.timeout), "the app is on the home screen")
        if !icon.isHittable { springboard.swipeLeft() }
        holdForMenu(icon)

        XCTAssertTrue(tapInMenu(springboard.buttons[name].firstMatch), "the icon offers \(name)")
    }

    /// `waitForExistence` has no opposite, and polling `.exists` in a loop races the query.
    private func waitForDisappearance(of element: XCUIElement) -> Bool {
        let gone = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == false"), object: element)
        return XCTWaiter().wait(for: [gone], timeout: Self.timeout) == .completed
    }
}
