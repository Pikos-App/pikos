import XCTest

/// A hardware keyboard's keys, on an iPhone as on an iPad, each pressed as a person would and checked by what it opens.
final class HardwareKeyboardTests: PikosUITestCase {
    override func setUp() async throws {
        try await super.setUp()
        XCTAssertTrue(app.buttons["New page"].firstMatch.waitForHittable(), "the shell is ready for keys")
        attachKeyboard()
    }

    // qa: IOS-109:2
    func testCommandNOpensQuickAddWhichCommandReturnAddsAndEscapeCancels() {
        app.typeKey("n", modifierFlags: .command)
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.waitForExistence(timeout: Self.timeout), "⌘N opens quick add")

        line.typeText("Trip notes")
        pressCommandReturn()
        XCTAssertTrue(line.waitForNonExistence(timeout: Self.timeout), "⌘Return adds and closes")
        showView("Inbox")
        assertRowExists("Trip notes")

        app.typeKey("n", modifierFlags: .command)
        XCTAssertTrue(line.waitForExistence(timeout: Self.timeout))
        line.typeText("Never mind")
        pressEscape()
        XCTAssertTrue(line.waitForNonExistence(timeout: Self.timeout), "Escape cancels")
        XCTAssertFalse(app.staticTexts["Never mind"].exists, "and adds nothing")
    }

    // qa: IOS-109:2
    func testCommandReturnAddsFromTheBodyWithWhatWasWrittenThere() {
        app.typeKey("n", modifierFlags: .command)
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.waitForExistence(timeout: Self.timeout))
        line.typeText("Trip notes")

        let body = app.webViews.firstMatch
        XCTAssertTrue(body.waitForExistence(timeout: Self.timeout))
        body.tap()
        XCTAssertTrue(app.buttons["Bold"].firstMatch.waitForExistence(timeout: Self.timeout), "the body has the keyboard")
        body.typeText("Pack the tent")
        pressCommandReturn()

        XCTAssertTrue(line.waitForNonExistence(timeout: Self.timeout), "⌘Return adds from the body")
        showView("Inbox")
        app.collectionViews.staticTexts["Trip notes"].firstMatch.tap()
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the tent"].waitForExistence(timeout: Self.timeout),
            "with the words typed just before it")
    }

    // qa: IOS-110:2
    func testCommandKSearchesAndCommandBracketGoesBack() {
        app.typeKey("k", modifierFlags: .command)
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: Self.timeout), "⌘K opens search")

        app.typeKey("[", modifierFlags: .command)
        XCTAssertTrue(field.waitForNonExistence(timeout: Self.timeout), "⌘[ leaves it")
    }

    // qa: IOS-110:2
    func testCommandBracketGoesBackFromAPageAndCommandWClosesIt() {
        quickAdd("Trip notes")
        showView("Inbox")
        let row = app.collectionViews.staticTexts["Trip notes"].firstMatch
        let title = textInput("Title")

        for key in ["[", "w"] {
            XCTAssertTrue(row.waitForExistence(timeout: Self.timeout))
            row.tap()
            XCTAssertTrue(title.waitForExistence(timeout: Self.timeout))
            let body = app.webViews.firstMatch
            XCTAssertTrue(body.waitForExistence(timeout: Self.timeout))
            body.tap()
            XCTAssertTrue(app.buttons["Bold"].firstMatch.waitForExistence(timeout: Self.timeout), "writing in the page")

            app.typeKey(key, modifierFlags: .command)
            XCTAssertTrue(body.waitForNonExistence(timeout: Self.timeout), "⌘\(key) leaves the page")
        }
    }

    // qa: IOS-111
    func testCommandCommaOpensSettingsWhichKeepsOtherKeysOutUntilEscape() {
        app.typeKey(",", modifierFlags: .command)
        let settings = app.navigationBars["Settings"].firstMatch
        XCTAssertTrue(settings.waitForExistence(timeout: Self.timeout), "⌘, opens settings")

        app.typeKey("k", modifierFlags: .command)
        pressEscape()
        XCTAssertTrue(settings.waitForNonExistence(timeout: Self.timeout), "Escape closes it")
        XCTAssertFalse(app.searchFields.firstMatch.exists, "with no search opened under it")
    }

    /// The simulator attaches its keyboard on the first keys a test presses in a launch, and those
    /// reach the app without their modifiers, so press one until it's answered.
    private func attachKeyboard() {
        let settings = app.navigationBars["Settings"].firstMatch
        for _ in 0..<4 {
            app.typeKey(",", modifierFlags: .command)
            if settings.waitForExistence(timeout: 3) { break }
        }
        settings.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(settings.waitForNonExistence(timeout: Self.timeout), "the keyboard is attached")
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
