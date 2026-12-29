import XCTest

/// Something saved from another app's share sheet, from the sheet to the Inbox. The sheet is the app's
/// debug share gallery's: the real one leaves its file in the App Group, not the test's own workspace.
final class SaveToPikosTests: PikosUITestCase {
    // qa: IOS-112
    func testSharedItemsWaitForTheNextOpenAndAreFiledOnce() throws {
        XCTAssertTrue(app.buttons["New page"].firstMatch.exists(within: Self.timeout))
        XCUIDevice.shared.press(.home)
        try leaveSharedItem(
            #"{"title":"How to bake bread","link":"https://example.com/bread","text":"Knead it"}"#)

        app.activate()

        XCTAssertTrue(app.staticTexts["Added to Inbox"].exists(within: Self.timeout), "says where it went")
        showView("Inbox")
        app.collectionViews.staticTexts["How to bake bread"].firstMatch.tap()
        let body = app.webViews.firstMatch
        XCTAssertTrue(
            body.links["https://example.com/bread"].exists(within: Self.timeout), "the body has its link")
        XCTAssertTrue(body.staticTexts["Knead it"].exists, "and its text")

        app.terminate()
        try leaveSharedItem(#"{"title":"Shared while closed","text":""}"#)
        app.launch()

        showView("Inbox")
        assertRowExists("Shared while closed", "a launch files it too")
        XCTAssertEqual(
            app.collectionViews.staticTexts.matching(identifier: "How to bake bread").count, 1,
            "the first isn't filed again")
    }

    func testAnItemThatCannotBeReadSaysSoAndDoesNotHoldUpTheOthers() throws {
        app.terminate()
        try leaveSharedItem("not an item")
        try leaveSharedItem(#"{"title":"Still filed","text":""}"#)

        app.launch()

        let alert = app.alerts["Couldn’t add something you shared to Pikos"]
        XCTAssertTrue(alert.exists(within: Self.timeout))
        alert.buttons["OK"].tap()
        showView("Inbox")
        assertRowExists("Still filed")
    }

    // qa: IOS-328
    func testWhatTheSheetSavesIsInTheInboxOnceWithItsNewTitle() {
        openSheet("link")
        title.tap()
        title.typeText("!")
        let newTitle = title.value as? String ?? ""
        XCTAssertEqual(newTitle.count, "How to bake bread!".count, "the title takes letters")
        app.buttons["Save"].tap()
        XCTAssertTrue(app.staticTexts["Closed"].exists(within: Self.timeout))

        relaunch(arguments: [])

        showView("Inbox")
        assertRowExists(newTitle)
    }

    // qa: IOS-329
    func testASaveThatFailsSaysSoInPlainWordsAndKeepsWhatWasShared() throws {
        let inTheWay = workspaceDirectory.appendingPathComponent("shared")
        try Data().write(to: inTheWay)
        openSheet("link")

        app.buttons["Save"].tap()

        let alert = app.alerts["Couldn’t save to Pikos"]
        XCTAssertTrue(alert.exists(within: Self.timeout))
        XCTAssertTrue(
            alert.staticTexts["Nothing was saved. Try again, or copy it into Pikos yourself."].exists,
            "says what to do, not the system's words about a file")
        alert.buttons["OK"].tap()
        try FileManager.default.removeItem(at: inTheWay)
        app.buttons["Save"].tap()
        XCTAssertTrue(app.staticTexts["Closed"].exists(within: Self.timeout), "a second try saves it")
    }

    // qa: IOS-330
    func testTheSheetSaysWhenSomethingSharedWillBeLeftOut() {
        openSheet("link")
        XCTAssertFalse(leftOut.exists, "nothing is left out of a link")

        openSheet("mixed")
        XCTAssertTrue(leftOut.exists)

        openSheet("unreadable")
        let alert = app.alerts["Couldn’t read what was shared"]
        XCTAssertTrue(alert.exists(within: Self.timeout))
        XCTAssertTrue(alert.staticTexts["Nothing was saved. Go back and share it again."].exists)
        alert.buttons["OK"].tap()
        XCTAssertTrue(leftOut.exists(within: Self.timeout))
        XCTAssertFalse(app.buttons["Save"].isEnabled, "there's nothing to save")
    }

    private var title: XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Title'")).firstMatch
    }

    private var leftOut: XCUIElement {
        app.staticTexts["Some of what you shared won’t be saved. Pikos takes links and text from here."]
    }

    private func openSheet(_ share: String) {
        relaunch(arguments: ["-PikosShareGallery", share])
        XCTAssertTrue(title.exists(within: Self.timeout), "the sheet is up")
    }

    private func relaunch(arguments: [String]) {
        app.terminate()
        app.launchArguments = arguments
        app.launch()
    }
}
