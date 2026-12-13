import XCTest

/// A hardware keyboard's keys, on an iPhone as on an iPad, each pressed as a person would and checked by what it opens.
final class HardwareKeyboardTests: PikosUITestCase {
    // qa: IOS-109:2
    func testCommandNOpensQuickAddWhichCommandReturnAddsAndEscapeCancels() {
        attachKeyboard()
        app.typeKey("n", modifierFlags: .command)
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout), "⌘N opens quick add")

        line.typeText("Trip notes")
        pressCommandReturn()
        XCTAssertTrue(line.isGone(within: Self.timeout), "⌘Return adds and closes")
        showView("Inbox")
        assertRowExists("Trip notes")

        app.typeKey("n", modifierFlags: .command)
        XCTAssertTrue(line.exists(within: Self.timeout))
        line.typeText("Never mind")
        pressEscape()
        XCTAssertTrue(line.isGone(within: Self.timeout), "Escape cancels")
        XCTAssertFalse(app.staticTexts["Never mind"].exists, "and adds nothing")
    }

    // qa: IOS-109:2
    func testCommandReturnAddsFromTheBodyWithWhatWasWrittenThere() {
        attachKeyboard()
        app.typeKey("n", modifierFlags: .command)
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        line.typeText("Trip notes")

        let body = app.webViews.firstMatch
        tapIntoBody()
        XCTAssertTrue(app.buttons["Bold"].firstMatch.exists(within: Self.timeout), "the body has the keyboard")
        body.typeText("Pack the tent")
        pressCommandReturn()

        XCTAssertTrue(line.isGone(within: Self.timeout), "⌘Return adds from the body")
        showView("Inbox")
        app.collectionViews.staticTexts["Trip notes"].firstMatch.tap()
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the tent"].exists(within: Self.timeout),
            "with the words typed just before it")
    }

    // qa: IOS-110:2
    func testCommandKSearchesAndCommandBracketGoesBack() {
        attachKeyboard()
        app.typeKey("k", modifierFlags: .command)
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout), "⌘K opens search")

        app.typeKey("[", modifierFlags: .command)
        XCTAssertTrue(field.isGone(within: Self.timeout), "⌘[ leaves it")
    }

    // qa: IOS-110:2
    func testCommandBracketGoesBackFromAPageAndCommandWClosesIt() {
        launch(with: ["Trip notes"])
        attachKeyboard()
        showView("Inbox")
        let row = app.collectionViews.staticTexts["Trip notes"].firstMatch
        let title = textInput("Title")

        for key in ["[", "w"] {
            XCTAssertTrue(row.exists(within: Self.timeout))
            row.tap()
            XCTAssertTrue(title.exists(within: Self.timeout))
            let body = app.webViews.firstMatch
            tapIntoBody()
            XCTAssertTrue(app.buttons["Bold"].firstMatch.exists(within: Self.timeout), "writing in the page")
            app.typeText("Pack")
            XCTAssertTrue(app.buttons["Bold"].firstMatch.exists, "and the bar stays once typing starts")

            app.typeKey(key, modifierFlags: .command)
            XCTAssertTrue(body.isGone(within: Self.timeout), "⌘\(key) leaves the page")
        }
    }

    // qa: IOS-111
    func testCommandCommaOpensSettingsWhichKeepsOtherKeysOutUntilEscape() {
        attachKeyboard()
        app.typeKey(",", modifierFlags: .command)
        let settings = app.navigationBars["Settings"].firstMatch
        XCTAssertTrue(settings.exists(within: Self.timeout), "⌘, opens settings")

        app.typeKey("k", modifierFlags: .command)
        pressEscape()
        XCTAssertTrue(settings.isGone(within: Self.timeout), "Escape closes it")
        XCTAssertFalse(app.searchFields.firstMatch.exists, "with no search opened under it")
    }

    /// The simulator attaches its keyboard on the first keys a test presses in a launch, and those
    /// reach the app without their modifiers, so press one until it's answered.
    private func attachKeyboard() {
        XCTAssertTrue(app.buttons["New page"].firstMatch.waitForHittable(), "the shell is ready for keys")
        let settings = app.navigationBars["Settings"].firstMatch
        for _ in 0..<4 {
            app.typeKey(",", modifierFlags: .command)
            if settings.exists(within: 3) { break }
        }
        settings.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(settings.isGone(within: Self.timeout), "the keyboard is attached")
    }

    /// ⌘. is Escape to iPadOS and reaches the app as that key, where XCTest's own `.escape` never
    /// arrives.
    private func pressEscape() {
        app.typeKey(".", modifierFlags: .command)
    }

    /// `"\n"` rather than `.return`, which XCTest sends as Control-C.
    private func pressCommandReturn() {
        app.typeKey("\n", modifierFlags: .command)
    }
}
