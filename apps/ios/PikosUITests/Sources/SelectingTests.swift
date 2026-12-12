import XCTest

/// Selecting pages in the list, and what can be done to several at once.
final class SelectingTests: PikosUITestCase {
    // qa: IOS-22
    func testSelectIsOfferedOnlyWhenThereIsAPageToSelect() {
        showView("Inbox")
        XCTAssertTrue(app.staticTexts["Nothing here yet"].exists(within: Self.timeout))
        XCTAssertFalse(app.buttons["Select"].exists, "an empty Inbox has nothing to select")

        quickAdd("Buy milk")
        assertRowExists("Buy milk")
        XCTAssertTrue(app.buttons["Select"].exists(within: 5), "a page to select brings it back")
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
        XCTAssertTrue(circle.exists(within: Self.timeout), "select mode draws the row's own circle")
        XCTAssertEqual(circle.frame.midX - row.frame.minX, checkboxCentre.x, accuracy: 1, "where the checkbox was")
        XCTAssertEqual(circle.frame.midY - row.frame.minY, checkboxCentre.y, accuracy: 1)

        circle.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.staticTexts["1 selected"].exists(within: 5), "the checkbox's place selects the page")
        XCTAssertTrue(title.isSelected, "and the row says so")

        title.tap()
        XCTAssertTrue(app.staticTexts["Select pages"].exists(within: 5), "a tap on the row takes it back")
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
        XCTAssertTrue(app.staticTexts["2 selected"].exists(within: 5))
        XCTAssertTrue(app.buttons["Move to folder"].exists, "Move reads as the hold menu's Move to folder")
        XCTAssertTrue(app.buttons["Delete 2 pages"].exists, "and Delete says how many pages")

        app.buttons["More"].firstMatch.tap()
        let priority = app.buttons["Priority"].firstMatch
        XCTAssertTrue(priority.exists(within: 5), "More holds Priority")
        priority.tap()
        let high = app.buttons["High"].firstMatch
        XCTAssertTrue(high.exists(within: 5))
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
            XCTAssertTrue(app.staticTexts[notice].exists(within: 5), notice)
        }

        chooseWhen("No date", for: ["Alpha errand", "Beta errand"])
        XCTAssertTrue(app.staticTexts["Cleared 2 dates"].exists(within: 5))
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
        XCTAssertTrue(app.staticTexts["Completed 2 pages"].exists(within: 5))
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
        XCTAssertTrue(undo.exists(within: 5))
        XCTAssertNotEqual(scheduledStart(titled: "Beta errand"), today)
        undo.tap()
        wait(until: {
            self.scheduledStart(titled: "Alpha errand") == nil && self.scheduledStart(titled: "Beta errand") == today
        })
        XCTAssertTrue(waitForDisappearance(of: undo))

        chooseWhen("No date", for: ["Beta errand", "Stretch"])
        XCTAssertTrue(undo.exists(within: 5))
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
        XCTAssertTrue(house.exists(within: 5))
        house.tap()
        XCTAssertTrue(app.staticTexts["Moved 2 pages to House"].exists(within: 5))
        XCTAssertEqual(folderName(titled: "Beta errand"), "House")

        app.buttons["Undo"].firstMatch.tap()
        wait(until: {
            self.folderName(titled: "Alpha errand") == "Errands" && self.folderName(titled: "Beta errand") == nil
        })
    }

    private func chooseWhen(_ choice: String, for titles: [String]) {
        select(titles)
        app.buttons["When"].firstMatch.tap()
        let item = app.buttons[choice].firstMatch
        XCTAssertTrue(item.exists(within: 5), "When offers \(choice)")
        item.tap()
    }
}
