import XCTest

/// Rows as VoiceOver reads them. XCTest still lists the checkbox and date a row hides from VoiceOver,
/// so these find the row by its whole label.
final class SpokenRowTests: PikosUITestCase {
    override class var launchEnvironment: [String: String] { ["PIKOS_ROWS_READ_WHOLE": "1"] }

    // qa: IOS-160:3
    func testAListRowIsOneButtonNamedAfterItsPageThenItsFactsAndOpensIt() {
        quickAdd("Water the plants today every day !high")

        let row = app.buttons["Water the plants, Today, High priority, Repeats"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: Self.timeout), "one element says the whole row")

        row.tap()
        XCTAssertTrue(textInput("Title").waitForExistence(timeout: Self.timeout), "and it opens the page")
    }

    // qa: IOS-160:3
    func testASearchResultReadsItsDateAsItsRowInTheListDoes() {
        quickAdd("Return the library book today !urgent")
        let label = "Return the library book, Today, Urgent priority"
        XCTAssertTrue(app.buttons[label].firstMatch.waitForExistence(timeout: Self.timeout))

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: Self.timeout))
        field.tap()
        field.typeText("library")

        let results = app.buttons.matching(identifier: label)
        wait(until: { results.allElementsBoundByIndex.contains { $0.isHittable } })
    }

    // qa: IOS-160:3
    func testInSelectModeARowSaysItIsSelectedAndItsReorderHandleNamesThePage() {
        showView("Inbox")
        quickAdd("Alpha errand")
        let row = app.buttons["Alpha errand"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: Self.timeout))

        app.buttons["Select"].firstMatch.tap()
        let handle = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder' AND label CONTAINS 'Alpha errand'"))
        XCTAssertTrue(handle.firstMatch.waitForExistence(timeout: Self.timeout), "the handle keeps the page's name")
        row.tap()

        XCTAssertTrue(app.staticTexts["1 selected"].waitForExistence(timeout: 5))
        XCTAssertTrue(row.isSelected)
    }

    // qa: IOS-162
    func testASectionsTitleAndCountAreOneElementBesideAPlainMoveToToday() {
        for title in ["Pay rent", "Book the car in"] {
            quickAdd("\(title) today")
            XCTAssertTrue(app.buttons["\(title), Today"].waitForExistence(timeout: Self.timeout))
        }
        alterWorkspace(
            """
            UPDATE page_schedules SET scheduled_start = '2020-01-01'
                WHERE page_id IN (SELECT id FROM pages WHERE title IN ('Pay rent', 'Book the car in'));
            UPDATE pages SET scheduled_start = '2020-01-01' WHERE title IN ('Pay rent', 'Book the car in')
            """)
        endInBackgroundAndRelaunch()

        let heading = app.descendants(matching: .any).matching(identifier: "Overdue, 2").firstMatch
        XCTAssertTrue(heading.waitForExistence(timeout: Self.timeout), "the title and its count read together")
        let button = app.buttons["Move to today"].firstMatch
        XCTAssertTrue(button.exists)
        XCTAssertFalse(heading.frame.intersects(button.frame), "with the button apart from it")
    }
}
