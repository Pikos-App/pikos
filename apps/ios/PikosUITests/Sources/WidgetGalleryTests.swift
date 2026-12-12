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

    private func openGallery(_ board: String) {
        app.terminate()
        app.launchArguments = ["-PikosWidgetGallery", board]
        app.launch()
    }
}
