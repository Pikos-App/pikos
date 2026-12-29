import XCTest

/// Writing in a page's body, by the taps and keys a person uses.
final class WritingTests: PikosUITestCase {
    // qa: IOS-239
    func testAPhotoPastedIntoAPageIsStoredAndStillThereWhenItOpensAgain() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        UIPasteboard.general.image = UIGraphicsImageRenderer(size: CGSize(width: 200, height: 120)).image { context in
            UIColor.systemTeal.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 200, height: 120))
        }
        tapIntoBody()
        app.typeText("Harbour")

        pasteFromTheMenu(at: app.webViews.firstMatch.staticTexts["Harbour"])

        let photo = app.webViews.buttons["Open photo"].firstMatch
        XCTAssertTrue(photo.exists(within: Self.timeout), "the photo is in the page")
        wait(until: { self.storedBody(titled: "Trip notes")?.contains("assets/") ?? false })
        XCTAssertFalse(storedBody(titled: "Trip notes")?.contains("blob:") ?? true)
        XCTAssertEqual(workspaceFiles(in: "assets").count, 1, "and its file is in the workspace")

        app.typeText("Lisbon")
        wait(until: { self.storedBody(titled: "Trip notes")?.contains("Lisbon") ?? false })
        endInBackgroundAndRelaunch()
        if !textInput("Title").exists(within: 2) { openPage("Trip notes") }

        XCTAssertTrue(photo.exists(within: Self.timeout))
        wait(until: { photo.frame.height > 100 })
    }

    // qa: IOS-240
    func testTickingATaskWhileReadingLeavesTheKeyboardAway() {
        launch(with: ["Shopping today"])
        openPage("Shopping")
        tapIntoBody()
        tapOnceStill(app.buttons["Task list"].firstMatch)
        wait(until: { self.app.buttons["Task list"].isSelected })
        app.typeText("Milk")
        app.buttons["Hide keyboard"].tap()
        XCTAssertTrue(app.buttons["Hide keyboard"].isGone(within: Self.timeout))

        tapOnceStill(app.webViews.firstMatch.switches.firstMatch)

        wait(until: { self.storedBody(titled: "Shopping")?.contains(#""checked":true"#) ?? false })
        XCTAssertFalse(app.keyboards.firstMatch.exists)
        XCTAssertFalse(app.buttons["Hide keyboard"].exists)
    }

    func testTappingALineInViewLeavesThePageWhereItWasUnderIt() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        tapIntoBody()
        app.typeText((1...14).map { "Item \($0)" }.joined(separator: "\n"))
        app.buttons["Hide keyboard"].tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout))
        let web = app.webViews.firstMatch
        let body = web.textViews.firstMatch
        func scrolled() -> CGFloat { web.settledFrame().minY - body.settledFrame().minY }
        let before = scrolled()

        web.staticTexts["Item 7"].tap()
        XCTAssertTrue(app.buttons["Hide keyboard"].exists(within: Self.timeout))
        app.typeText("s")

        XCTAssertEqual(scrolled(), before, accuracy: 1)
    }

    // qa: IOS-242
    func testAListItemIsIndentedAndBroughtBackFromTheFormattingMenu() {
        launch(with: ["Shopping today"])
        openPage("Shopping")
        tapIntoBody()
        tapOnceStill(app.buttons["Bullet list"].firstMatch)
        app.typeText("Fruit\nApples")
        let apples = app.webViews.firstMatch.staticTexts["Apples"]
        XCTAssertTrue(apples.exists(within: Self.timeout))
        let before = apples.settledFrame().minX

        app.buttons["More formatting"].tap()
        app.buttons["Indent"].firstMatch.tap()
        wait(until: { apples.frame.minX > before + 10 })

        app.buttons["More formatting"].tap()
        app.buttons["Outdent"].firstMatch.tap()
        wait(until: { apples.frame.minX == before })
    }

    // qa: IOS-241
    func testTheLineBeingTypedStaysWellAboveTheFormattingBar() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        tapIntoBody()

        app.typeText(String(repeating: "Day\n", count: 25) + "The end")

        let lastLine = app.webViews.firstMatch.staticTexts["The end"]
        XCTAssertTrue(lastLine.exists(within: Self.timeout))
        let bar = app.buttons["Bold"].firstMatch
        let clearSpace = bar.settledFrame().minY - lastLine.settledFrame().maxY
        XCTAssertGreaterThan(clearSpace, 80)
    }

    /// The header and the formatting bar slide as the keyboard comes and goes, and a tap aimed mid-slide
    /// lands beside its target.
    private func tapOnceStill(_ element: XCUIElement) {
        XCTAssertTrue(element.exists(within: Self.timeout))
        _ = element.settledFrame()
        element.tap()
    }

    private func pasteFromTheMenu(at text: XCUIElement) {
        text.tap()
        let paste = app.menuItems["Paste"].firstMatch
        // The first tap may only place the caret; the menu opens on a tap where it already is.
        if !paste.exists(within: 1) { text.tap() }
        XCTAssertTrue(paste.exists(within: Self.timeout), "the edit menu offers Paste")
        paste.tap()
    }
}
