import XCTest

/// What is still there once the app has been quit, or ended by iOS, and opened again.
final class ComingBackTests: PikosUITestCase {
    // qa: IOS-40
    func testAPageIsStillThereAfterTheAppIsQuitAndOpenedAgain() {
        quickAdd("Buy milk today")
        assertRowExists("Buy milk")

        app.terminate()
        app.launch()

        assertRowExists("Buy milk", "the page outlives the process that wrote it")
    }

    // qa: IOS-114
    func testThePageBeingReadComesBackAfterTheSystemEndsTheApp() {
        quickAdd("Trip notes today")
        assertRowExists("Trip notes")
        app.staticTexts["Trip notes"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout))

        endInBackgroundAndRelaunch()

        let title = textInput("Title")
        XCTAssertTrue(title.exists(within: Self.timeout), "the page is open again")
        XCTAssertEqual(title.value as? String, "Trip notes")
    }

    // qa: IOS-115
    func testTheViewAndTheCalendarsSpanComeBackAfterTheSystemEndsTheApp() {
        app.buttons["Switch view"].firstMatch.tap()
        let newFolder = app.buttons["New folder"].firstMatch
        XCTAssertTrue(newFolder.exists(within: Self.timeout))
        newFolder.tap()
        app.typeText("Errands\n")
        quickAdd("Buy stamps")
        assertRowExists("Buy stamps")
        app.staticTexts["Buy stamps"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout))

        endInBackgroundAndRelaunch()

        XCTAssertTrue(textInput("Title").exists(within: Self.timeout), "the page is open again")
        app.navigationBars.buttons["Back"].firstMatch.tap()
        let switcher = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(switcher.exists(within: Self.timeout))
        XCTAssertEqual(switcher.value as? String, "Errands", "Back goes to the folder it was opened from")

        app.buttons["Calendar"].firstMatch.tap()
        let span = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch
        XCTAssertTrue(span.exists(within: Self.timeout))
        span.tap()
        app.buttons["Three days"].firstMatch.tap()
        let todayHeader = app.descendants(matching: .any).matching(
            NSPredicate(format: "label == %@", Date().formatted(.dateTime.weekday(.wide).month(.wide).day()))
        ).firstMatch
        XCTAssertTrue(todayHeader.exists(within: Self.timeout))

        endInBackgroundAndRelaunch()

        XCTAssertTrue(todayHeader.exists(within: Self.timeout), "the calendar is back, on three days")
    }

    // qa: IOS-19
    /// A workspace a test build made under a migration number that now means something else.
    func testAWorkspaceFromAnotherBuildIsSetAsideAndANewOneWorks() {
        showView("Inbox")
        assertRowExists("Nothing here yet")
        app.terminate()
        alterWorkspace("UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = 13")
        app.launch()

        let note = app.alerts["Started a new workspace"]
        XCTAssertTrue(note.exists(within: Self.timeout), "the reader is told, once")
        note.buttons["OK"].tap()
        quickAdd("Buy milk today")
        assertRowExists("Buy milk", "and capture writes to the new workspace")
    }
}
