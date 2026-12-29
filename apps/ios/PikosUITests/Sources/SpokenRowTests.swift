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

    // qa: IOS-252:5
    func testAPageOnNowReadsNowOnItsRowInSearchAndOnItsDateChip() {
        launch(with: ["Design review today", "Water the plants today"])
        assertRowExists("Design review")
        let clock = DateFormatter()
        clock.locale = Locale(identifier: "en_US_POSIX")
        clock.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        let start = clock.string(from: Date(timeIntervalSinceNow: -3600))
        let end = clock.string(from: Date(timeIntervalSinceNow: 3600))
        alterWorkspace(
            """
            UPDATE page_schedules SET scheduled_start = '\(start)', scheduled_end = '\(end)'
                WHERE page_id = (SELECT id FROM pages WHERE title = 'Design review');
            UPDATE pages SET scheduled_start = '\(start)', scheduled_end = '\(end)' WHERE title = 'Design review'
            """)
        endInBackgroundAndRelaunch()

        let row = NSPredicate(format: "label BEGINSWITH 'Design review, Now, until '")
        XCTAssertTrue(app.buttons.matching(row).firstMatch.exists(within: Self.timeout), "the row says when it ends")
        let date = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'When: Now, until '")).firstMatch
        XCTAssertTrue(date.exists, "and so does its date")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.tap()
        field.typeText("review")
        let results = app.buttons.matching(row)
        wait(until: { results.allElementsBoundByIndex.contains { $0.isHittable } })

        results.allElementsBoundByIndex.first { $0.isHittable }?.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout))
        XCTAssertTrue(date.exists(within: Self.timeout), "the open page's date chip")
    }
}
