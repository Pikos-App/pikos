import XCTest

/// Priority and lateness with Differentiate Without Colour on. The marks are hidden from
/// accessibility, so each is found by the room it takes beside its text.
final class WithoutColorTests: PikosUITestCase {
    // qa: IOS-145:2
    func testAPriorityAndALateDateGetMarksOnlyWithDifferentiateWithoutColourOn() {
        quickAdd("Pay rent today !urgent")
        quickAdd("Buy milk today")
        assertRowExists("Buy milk")
        alterWorkspace(
            """
            UPDATE page_schedules SET scheduled_start = '2020-01-01'
                WHERE page_id = (SELECT id FROM pages WHERE title = 'Pay rent');
            UPDATE pages SET scheduled_start = '2020-01-01' WHERE title = 'Pay rent'
            """)

        let urgent = app.collectionViews.staticTexts["Pay rent"].firstMatch
        let plain = app.collectionViews.staticTexts["Buy milk"].firstMatch
        let late = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'When: Overdue'")).firstMatch

        endInBackgroundAndRelaunch()
        XCTAssertTrue(late.waitForExistence(timeout: Self.timeout), "the page is overdue")
        let dateWidth = late.frame.width
        XCTAssertEqual(urgent.frame.minX, plain.frame.minX, accuracy: 1, "no mark with the setting off")

        app.launchEnvironment["PIKOS_WITHOUT_COLOR"] = "1"
        endInBackgroundAndRelaunch()
        XCTAssertTrue(late.waitForExistence(timeout: Self.timeout))
        XCTAssertGreaterThan(urgent.frame.minX, plain.frame.minX + 5, "the urgent title has its mark")
        XCTAssertGreaterThan(late.frame.width, dateWidth + 5, "and the late date its glyph")
    }

    // qa: IOS-145:2
    func testAWidgetsUrgentPageGetsItsMarkWithDifferentiateWithoutColourOn() {
        app.terminate()
        app.launchArguments = ["-PikosWidgetGallery", "list"]
        app.launchEnvironment["PIKOS_WITHOUT_COLOR"] = "1"
        app.launch()

        // The small size, whose titles aren't links: a link's frame takes in the mark.
        let widget = app.otherElements["systemSmall widget"].firstMatch
        XCTAssertTrue(widget.waitForExistence(timeout: Self.timeout))
        let urgent = widget.staticTexts["File Q1 estimated tax payment"].firstMatch
        let plain = widget.staticTexts["Water the plants"].firstMatch
        XCTAssertGreaterThan(urgent.frame.minX, plain.frame.minX + 5)
    }
}
