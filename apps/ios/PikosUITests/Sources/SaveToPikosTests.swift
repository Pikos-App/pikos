import XCTest

/// Something saved from another app's share sheet, from the file the sheet leaves to the Inbox. The
/// sheet itself isn't driven: an unsigned build has no App Group for it to leave the file in.
final class SaveToPikosTests: PikosUITestCase {
    // qa: IOS-112
    func testSharedItemsWaitForTheNextOpenAndAreFiledOnce() throws {
        XCTAssertTrue(app.buttons["New page"].firstMatch.waitForExistence(timeout: Self.timeout))
        XCUIDevice.shared.press(.home)
        try leaveSharedItem(
            #"{"title":"How to bake bread","link":"https://example.com/bread","text":"Knead it"}"#)

        app.activate()

        XCTAssertTrue(app.staticTexts["Added to Inbox"].waitForExistence(timeout: Self.timeout), "says where it went")
        showView("Inbox")
        app.collectionViews.staticTexts["How to bake bread"].firstMatch.tap()
        let body = app.webViews.firstMatch
        XCTAssertTrue(
            body.links["https://example.com/bread"].waitForExistence(timeout: Self.timeout), "the body has its link")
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

        let alert = app.alerts["Couldn't add something you shared to Pikos"]
        XCTAssertTrue(alert.waitForExistence(timeout: Self.timeout))
        alert.buttons["OK"].tap()
        showView("Inbox")
        assertRowExists("Still filed")
    }
}
