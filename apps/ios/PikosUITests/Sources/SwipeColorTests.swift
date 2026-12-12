import XCTest

final class SwipeColorTests: PikosUITestCase {
    // qa: IOS-146
    func testDeleteIsRedOnAPageAndATrashedPage() throws {
        showView("Inbox")
        quickAdd("Old receipt")
        assertRowExists("Old receipt")
        row(titled: "Old receipt").swipeLeft()
        try assertIsRed(app.collectionViews.buttons["Delete"].firstMatch)
        app.collectionViews.buttons["Delete"].firstMatch.tap()
        XCTAssertTrue(row(titled: "Old receipt").waitForNonExistence(timeout: Self.timeout))

        app.buttons["Switch view"].firstMatch.tap()
        app.buttons["Trash"].firstMatch.tap()
        let trashed = row(titled: "Old receipt")
        XCTAssertTrue(trashed.waitForExistence(timeout: Self.timeout))
        trashed.swipeLeft()
        try assertIsRed(app.buttons["Delete forever"].firstMatch)
    }

    /// Judged on the button's average colour, which its white glyph lightens but doesn't turn.
    private func assertIsRed(_ button: XCUIElement, file: StaticString = #filePath, line: UInt = #line) throws {
        XCTAssertTrue(button.waitForExistence(timeout: 5), "the swipe offers it", file: file, line: line)
        let color = try averageColor(of: button)

        XCTAssertGreaterThan(color.red, color.green + 60, "\(button.label) is \(color)", file: file, line: line)
    }
}
