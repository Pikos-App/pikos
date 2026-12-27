import XCTest

/// Rows as VoiceOver reads them. XCTest still lists the checkbox and date a row hides from VoiceOver,
/// so these find the row by its whole label.
final class SpokenRowTests: PikosUITestCase {
    override class var launchEnvironment: [String: String] { ["PIKOS_ROWS_READ_WHOLE": "1"] }

    // qa: IOS-160:3
    func testAListRowIsOneButtonNamedAfterItsPageThenItsFactsAndOpensIt() {
        launch(with: ["Water the plants today every day !high"])

        let row = app.buttons["Water the plants, Today, High priority, Repeats"].firstMatch
        XCTAssertTrue(row.exists(within: Self.timeout), "one element says the whole row")

        row.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout), "and it opens the page")
    }

    // qa: IOS-160:3
    func testASearchResultReadsItsDateAsItsRowInTheListDoes() {
        launch(with: ["Return the library book today !urgent"])
        let label = "Return the library book, Today, Urgent priority"
        XCTAssertTrue(app.buttons[label].firstMatch.exists(within: Self.timeout))

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.tap()
        field.typeText("library")

        let results = app.buttons.matching(identifier: label)
        wait(until: { results.allElementsBoundByIndex.contains { $0.isHittable } })
    }

    // qa: IOS-160:3
    func testInSelectModeARowSaysItIsSelectedAndItsReorderHandleNamesThePage() {
        launch(with: ["Alpha errand"])
        showView("Inbox")
        let row = app.buttons["Alpha errand"].firstMatch
        XCTAssertTrue(row.exists(within: Self.timeout))

        app.buttons["Select"].firstMatch.tap()
        let handle = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder' AND label CONTAINS 'Alpha errand'"))
        XCTAssertTrue(handle.firstMatch.exists(within: Self.timeout), "the handle keeps the page's name")
        row.tap()

        XCTAssertTrue(app.staticTexts["1 selected"].exists(within: 5))
        XCTAssertTrue(row.isSelected)
    }

    // qa: IOS-162
    func testASectionsTitleAndCountAreOneElementBesideAPlainMoveToToday() {
        launch(with: ["Pay rent today", "Book the car in today", "Buy stamps today"])
        for title in ["Pay rent", "Book the car in"] {
            XCTAssertTrue(app.buttons["\(title), Today"].exists(within: Self.timeout))
        }
        alterWorkspace(
            """
            UPDATE page_schedules SET scheduled_start = '2020-01-01'
                WHERE page_id IN (SELECT id FROM pages WHERE title IN ('Pay rent', 'Book the car in'));
            UPDATE pages SET scheduled_start = '2020-01-01' WHERE title IN ('Pay rent', 'Book the car in')
            """)
        endInBackgroundAndRelaunch()

        let heading = app.descendants(matching: .any).matching(identifier: "Overdue, 2").firstMatch
        XCTAssertTrue(heading.exists(within: Self.timeout), "the title and its count read together")
        let button = app.buttons["Move to today"].firstMatch
        XCTAssertTrue(button.exists)
        XCTAssertFalse(heading.frame.intersects(button.frame), "with the button apart from it")
        XCTAssertTrue(
            app.descendants(matching: .any).matching(identifier: "Scheduled, 1").firstMatch.exists,
            "today's own pages are headed as on the Mac")
    }
}
