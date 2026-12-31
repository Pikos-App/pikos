import XCTest

/// Pikos from outside the app: its widgets on the home screen, the home screen's search, and the
/// workspace it opens when nothing hands it one.
final class HomeScreenTests: PikosUITestCase {
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override class var usesAppGroup: Bool { true }

    // qa: IOS-58
    func testAPageIsStillThereAfterAForceQuitInTheWorkspaceThePhoneKeeps() {
        app.terminate()
        app.launchEnvironment["PIKOS_WORKSPACE_DIRECTORY"] = nil
        app.launch()
        quickAdd("Fix the gate today")
        assertRowExists("Fix the gate")
        XCTAssertNotNil(pageId(titled: "Fix the gate"), "the page is in the App Group")

        app.terminate()
        app.launch()

        assertRowExists("Fix the gate", "the page is there after a relaunch")
    }

    // qa: IOS-346
    func testTheSwipeTipLeavesAFirstPageAloneAndComesTheNextTimePikosOpens() throws {
        app.terminate()
        app.launchEnvironment["PIKOS_WORKSPACE_DIRECTORY"] = nil
        _ = try emptiedAppGroup()
        app.launch()
        let tip = app.staticTexts["Swipe, or hold and drag"].firstMatch
        quickAdd("Fix the gate today")
        assertRowExists("Fix the gate")
        XCTAssertFalse(tip.exists(within: 3), "nothing sits over the first page as it lands")

        app.terminate()
        app.launch()

        XCTAssertTrue(tip.exists(within: Self.timeout), "the next opening teaches the swipe")
    }

    // qa: IOS-61
    func testTheHomeScreensSearchFindsAPageAndOpensIt() {
        launch(with: ["Quibbleworth today"])
        assertRowExists("Quibbleworth")
        // The search index follows a change about four seconds later, and nothing on screen says it has.
        Thread.sleep(forTimeInterval: 6)

        XCUIDevice.shared.press(.home)
        springboard.swipeDown()
        let spotlight = XCUIApplication(bundleIdentifier: "com.apple.Spotlight")
        let field = spotlight.textFields["SpotlightSearchField"].firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout), "the home screen's search is open")
        field.typeText("Quibbleworth")

        let result = spotlight.cells.matching(NSPredicate(format: "label BEGINSWITH 'Quibbleworth, Inbox'")).firstMatch
        XCTAssertTrue(result.exists(within: Self.timeout), "the page is found, with where it lives")
        result.tap()

        let title = textInput("Title")
        XCTAssertTrue(title.exists(within: Self.timeout), "a tap opens a page")
        XCTAssertEqual(title.value as? String, "Quibbleworth")
    }

    // qa: IOS-63
    func testEachSizeOfTheListAndCalendarWidgetsTicksAPageWhereItSits() throws {
        let titles = (1...6).map { "Water plant \($0) in the greenhouse before anybody else is awake" }
        launch(with: titles.map { "\($0) today" })
        assertRowExists(titles[0])
        removeWidgets()

        for widget in ["List", "Calendar"] {
            for size in ["Small", "Medium", "Large"] {
                let placed = addWidget(widget, size: size)
                let title = placed.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Water plant'")).firstMatch
                XCTAssertTrue(title.exists(within: Self.timeout), "\(size) \(widget) shows a page")
                let name = title.label
                XCTAssertTrue(placed.frame.contains(title.frame), "\(size) \(widget) cuts a long title to fit")
                let box = try XCTUnwrap(
                    placed.buttons.matching(identifier: "Mark as done").allElementsBoundByIndex
                        .first { abs($0.frame.midY - title.frame.midY) < $0.frame.height / 2 },
                    "\(size) \(widget) has a checkbox beside the page")

                box.tap()

                XCTAssertTrue(
                    placed.staticTexts[name].isGone(within: Self.timeout), "\(size) \(widget) drops the ticked page")
                XCTAssertEqual(pageColumn("status", titled: name), "done")
                XCTAssertFalse(app.state == .runningForeground, "without opening Pikos")
                removeWidgetsOnThisPage()
            }
        }
    }

    // qa: IOS-68
    func testTheCalendarWidgetsAllDayPagesGoOnceTurnedOff() {
        launch(with: ["Bring the bins in today"])
        assertRowExists("Bring the bins in")
        removeWidgets()
        let placed = addWidget("Calendar", size: "Medium")
        let allDay = placed.staticTexts["Bring the bins in"].firstMatch
        XCTAssertTrue(allDay.exists(within: Self.timeout), "a widget nobody has edited shows all-day pages")

        editWidget(placed)
        let setting = springboard.switches["All-day pages"].firstMatch
        XCTAssertTrue(setting.exists(within: Self.timeout), "the widget has the setting")
        setting.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertEqual(setting.value as? String, "0", "it's off")
        closeWidgetSettings()

        XCTAssertTrue(allDay.isGone(within: Self.timeout))
        removeWidgetsOnThisPage()
    }

    // MARK: - The home screen

    private var widgets: XCUIElementQuery {
        springboard.icons.matching(NSPredicate(format: "identifier == 'Pikos Dev' AND value == 'Widget'"))
    }

    private func addWidget(_ name: String, size: String) -> XCUIElement {
        openPicker()
        showInPicker(name, size: size)

        return placeShownWidget()
    }

    private func startEditingTheHomeScreen() {
        XCUIDevice.shared.press(.home)
        let emptySpot = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72))
        let done = springboard.buttons["Done"].firstMatch
        for _ in 0..<3 where !done.exists(within: 2) { emptySpot.press(forDuration: 2) }
        XCTAssertTrue(done.exists, "the home screen can be edited")
    }

    private func openPicker() {
        startEditingTheHomeScreen()
        springboard.buttons["Edit"].firstMatch.tap()
        springboard.buttons["Add Widget"].firstMatch.tap()
        let search = springboard.searchFields["Search Widgets"].firstMatch
        XCTAssertTrue(search.exists(within: Self.timeout), "the widget picker is open")
        search.tap()
        search.typeText("Pikos")
        let pikos = springboard.cells["Pikos Dev"].firstMatch
        XCTAssertTrue(pikos.exists(within: Self.timeout), "the picker lists Pikos")
        pikos.tap()
    }

    /// Swipe Pikos's own page of the picker to a widget.
    private func showInPicker(_ name: String, size: String) {
        let preview = springboard.buttons
            .matching(NSPredicate(format: "label == %@ AND value == %@", "Pikos Dev, \(name)", "Widget, \(size)")).firstMatch
        let add = springboard.buttons.matching(NSPredicate(format: "label ENDSWITH 'Add Widget'")).firstMatch
        XCTAssertTrue(add.exists(within: Self.timeout), "Pikos's widgets are shown")
        let screen = springboard.windows.firstMatch.frame
        for _ in 0..<8 where !(preview.exists && abs(preview.settledFrame().midX - screen.midX) < 20) {
            springboard.swipeLeft()
        }
        XCTAssertTrue(preview.exists, "the picker has the \(size) \(name)")
    }

    private func placeShownWidget() -> XCUIElement {
        springboard.buttons.matching(NSPredicate(format: "label ENDSWITH 'Add Widget'")).firstMatch.tap()
        let done = springboard.buttons["Done"].firstMatch
        XCTAssertTrue(done.waitForHittable(), "the picker closes")
        done.tap()
        let placed = widgets.firstMatch
        XCTAssertTrue(placed.waitForHittable(), "the widget is on the home screen")

        return placed
    }

    private func editWidget(_ widget: XCUIElement) {
        holdForMenu(widget)
        XCTAssertTrue(tapInMenu(springboard.buttons["Edit Widget"].firstMatch), "the widget can be edited")
    }

    private func goHome() {
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(springboard.icons["Safari"].firstMatch.waitForHittable(), "the home screen is up")
    }

    private func closeWidgetSettings() {
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9)).tap()
        XCTAssertTrue(springboard.icons["Safari"].firstMatch.waitForHittable(), "the widget's settings close")
    }

    /// Widgets outlive a test that failed, and only the home page on screen lists its own.
    private func removeWidgets() {
        goHome()
        // From the app, the home button returns to the page last shown. From there, it goes to the first.
        goHome()
        let position = springboard.pageIndicators.firstMatch.value as? String ?? ""
        let pages = position.split(separator: " ").last.flatMap { Int($0) } ?? 1
        for page in 1...pages {
            removeWidgetsOnThisPage()
            if page < pages { springboard.swipeLeft() }
        }
    }

    private func removeWidgetsOnThisPage() {
        let widget = widgets.firstMatch
        while widget.waitForHittable(timeout: 2) {
            holdForMenu(widget)
            XCTAssertTrue(tapInMenu(springboard.buttons["Remove Widget"].firstMatch), "the widget can be removed")
            let confirm = springboard.alerts.buttons["Remove"].firstMatch
            XCTAssertTrue(confirm.exists(within: Self.timeout), "removing it asks first")
            confirm.tap()
            XCTAssertTrue(confirm.isGone(within: Self.timeout))
        }
    }
}
