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

    // qa: IOS-348
    func testThePagesBodyIsNamedForVoiceOverBlankAndWritten() {
        launch(with: ["Shopping today"])
        openPage("Shopping")
        let body = app.webViews.textViews["Page content"].firstMatch
        XCTAssertTrue(body.exists(within: Self.timeout), "named while blank")

        tapIntoBody()
        app.typeText("Milk")

        XCTAssertTrue(app.webViews.staticTexts["Milk"].exists(within: Self.timeout))
        XCTAssertTrue(body.exists, "and named with words in it")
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

    // qa: IOS-263
    func testTypingTwoBracketsLinksThePagePickedAndATapOpensIt() {
        launch(with: ["Trip plan today", "Trip budget", "Shopping today"])
        openPage("Shopping")
        tapIntoBody()

        app.typeText("See [[trip")
        XCTAssertTrue(offered("Trip budget").exists(within: Self.timeout))
        app.typeText(" pl")
        XCTAssertTrue(offered("Trip budget").isGone(within: Self.timeout), "typing on narrows the list")
        offered("Trip plan").tap()

        XCTAssertTrue(app.buttons["Bold"].exists(within: Self.timeout), "the formatting bar is back")
        app.typeText("first")
        app.buttons["Hide keyboard"].tap()
        let body = app.webViews.firstMatch
        XCTAssertTrue(body.staticTexts["Trip plan"].exists(within: Self.timeout))
        wait(until: { self.storedBody(titled: "Shopping")?.contains("pageLink") == true })

        body.staticTexts["Trip plan"].tap()
        let onTripPlan = NSPredicate(format: "value == 'Trip plan'")
        wait(for: [expectation(for: onTripPlan, evaluatedWith: textInput("Title"))], timeout: Self.timeout)
    }

    // qa: IOS-264
    func testTheLinkButtonLinksAPageFromQuickAddAndClosingTheListLeavesNoBrackets() {
        launch(with: ["Trip plan today"])
        openPage("Trip plan")
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["New page"].firstMatch.tap()
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        line.typeText("Shopping today")
        tapIntoBody()
        app.typeText("See ")

        tapOnceStill(app.buttons["Link"].firstMatch)
        XCTAssertTrue(offered("Trip plan").exists(within: Self.timeout), "the pages opened last come first")
        app.buttons["Close page links"].tap()
        XCTAssertTrue(app.buttons["Bold"].exists(within: Self.timeout))

        tapOnceStill(app.buttons["Link"].firstMatch)
        tapOnceStill(offered("Trip plan"))
        XCTAssertTrue(app.buttons["Bold"].exists(within: Self.timeout))
        app.buttons["Add"].firstMatch.tap()

        assertRowExists("Shopping")
        let body = storedBody(titled: "Shopping") ?? ""
        XCTAssertTrue(body.contains("pageLink"), body)
        XCTAssertFalse(body.contains("[["), body)
    }

    // qa: IOS-265
    func testTheLinkButtonTakesAWebAddressForTheSelectedWords() {
        launch(with: ["Shopping today"])
        openPage("Shopping")
        tapIntoBody()
        app.typeText("Recipe")
        app.webViews.firstMatch.staticTexts["Recipe"].doubleTap()

        tapOnceStill(app.buttons["Link"].firstMatch)
        tapOnceStill(app.buttons["Web address"].firstMatch)
        let address = app.alerts.textFields.firstMatch
        XCTAssertTrue(address.exists(within: Self.timeout))
        address.typeText("example.com")
        app.alerts.buttons["Done"].tap()

        wait(until: { self.storedBody(titled: "Shopping")?.contains("https://example.com") == true })
        let body = storedBody(titled: "Shopping") ?? ""
        XCTAssertTrue(body.contains(#""text":"Recipe""#), body)
        XCTAssertFalse(body.contains("[["), body)
    }

    func testBoldFromTheSystemsMenuIsStoredAsThePagesOwn() {
        launch(with: ["Shopping today"])
        openPage("Shopping")
        tapIntoBody()
        app.typeText("Recipe")
        app.webViews.firstMatch.staticTexts["Recipe"].doubleTap()

        let more = app.buttons["Forward"].firstMatch
        XCTAssertTrue(more.exists(within: Self.timeout), "the edit menu has more to show")
        more.tap()
        tapOnceStill(app.buttons["Format"].firstMatch)
        // The formatting bar has a Bold of its own, behind the menu.
        let bolds = app.buttons.matching(identifier: "Bold")
        wait(until: { bolds.count > 1 })
        bolds.element(boundBy: bolds.count - 1).tap()

        wait(until: { self.storedBody(titled: "Shopping")?.contains(#""marks":[{"type":"bold"}],"text":"Recipe""#) == true })
    }

    func testShakingThePhoneTakesBackWhatWasTypedInAPage() {
        launch(with: ["Shopping today"])
        openPage("Shopping")
        tapIntoBody()
        app.typeText("Recipe")
        wait(until: { self.storedBody(titled: "Shopping")?.contains("Recipe") == true })

        shakeAndUndo()

        wait(until: { self.storedBody(titled: "Shopping")?.contains("Recipe") == false })
    }

    func testShakingThePhoneTakesBackWhatWasTypedInQuickAdd() {
        app.buttons["New page"].firstMatch.tap()
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        line.typeText("Fix the sink tomorrow")
        let readDay = app.buttons["When: Tomorrow"].firstMatch
        XCTAssertTrue(readDay.exists(within: 5), "the typed day is read")

        shakeAndUndo()

        XCTAssertTrue(readDay.isGone(within: 5), "the day goes with the words")
        XCTAssertFalse((line.value as? String ?? "").contains("tomorrow"))
    }

    /// XCTest can't shake a phone. This is the notice the Simulator app's own Shake sends.
    private func shakeAndUndo() {
        CFNotificationCenterPostNotification(
            CFNotificationCenterGetDarwinNotifyCenter(),
            CFNotificationName("com.apple.UIKit.SimulatorShake" as CFString), nil, nil, true)
        let undo = app.alerts.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.exists(within: Self.timeout), "iOS offers to undo")
        undo.tap()

        // The first undo on a phone waits behind iOS's tip about its three-finger gesture.
        let tip = app.buttons["OK"].firstMatch
        if tip.exists(within: 2) { tip.tap() }
    }

    /// A page in the list over the keyboard, read with its date after its title.
    private func offered(_ title: String) -> XCUIElement {
        app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", title)).firstMatch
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
