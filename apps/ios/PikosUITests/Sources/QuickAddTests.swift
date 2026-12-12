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
        let lefts = chips.map(\.frame.minX)
        XCTAssertEqual(lefts, lefts.sorted(), "in the Mac's order")

        input.tap()
        input.typeText("Water the plants")
        chips[1].tap()
        app.buttons["Every day"].firstMatch.tap()
        XCTAssertTrue(app.buttons["When: Today"].exists(within: 5), "a repeat starts today")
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
        app.typeText("Pack the charger")
        app.buttons["Add"].firstMatch.tap()

        assertRowExists("Trip notes")
        app.staticTexts["Trip notes"].firstMatch.tap()
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the charger"].exists(within: Self.timeout),
            "what was written in the editor opens as the page's body, typed up to the tap on Add")
        XCTAssertEqual(textInput("Subtitle").value as? String, "For the weekend", "under its subtitle")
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

    // qa: IOS-54
    /// A line with no date added in Upcoming is dated today, Upcoming's first day, so it stays in view.
    func testAPageAddedInUpcomingStaysInUpcoming() {
        showView("Upcoming")
        quickAdd("Call the plumber")
        assertRowExists("Call the plumber", "the new page is in the view on screen")
    }
}
