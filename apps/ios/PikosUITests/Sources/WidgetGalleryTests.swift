import XCTest

/// The widgets' own views, through the app's debug widget gallery.
final class WidgetGalleryTests: PikosUITestCase {
    // qa: IOS-172
    func testAnUrgentPagesCheckboxIsVioletRatherThanTheOverdueRed() throws {
        openGallery("list")

        let urgent = app.otherElements["systemSmall widget"].firstMatch.buttons["Mark as done"].firstMatch
        XCTAssertTrue(urgent.waitForExistence(timeout: Self.timeout))

        let color = try averageColor(of: urgent)
        XCTAssertGreaterThan(color.blue, color.red, "the checkbox is \(color)")
    }

    // qa: IOS-173
    func testAWidgetsFirstDrawHasRows() {
        openGallery("placeholder")

        let widgets = app.otherElements.matching(NSPredicate(format: "identifier ENDSWITH ' widget'"))
        XCTAssertTrue(widgets.firstMatch.waitForExistence(timeout: Self.timeout))
        XCTAssertEqual(widgets.count, 4)

        for widget in widgets.allElementsBoundByIndex {
            XCTAssertTrue(widget.buttons["Mark as done"].firstMatch.exists, "\(widget.identifier) has a row")
        }
    }

    private func openGallery(_ board: String) {
        app.terminate()
        app.launchArguments = ["-PikosWidgetGallery", board]
        app.launch()
    }
}
