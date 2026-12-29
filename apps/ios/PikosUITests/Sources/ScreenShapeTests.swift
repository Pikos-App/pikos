import XCTest

/// The shell's arrangements, each on the device that gets it, and what survives going from one to
/// another mid-task.
///
/// Both panes stay in the accessibility tree whether or not they are on screen, so these assert
/// on `isHittable` and on frames rather than on existence.
final class ScreenShapeTests: PikosUITestCase {
    // qa: IOS-23
    func testTheSidewaysPhoneShowsTheListBesideTheCalendarAndOffersNoWeek() throws {
        try requirePhone()
        launch(with: ["Trip notes"])
        rotate(to: .landscapeLeft)

        let switcher = app.buttons["Switch view"].firstMatch
        let calendarTitle = visibleDays
        XCTAssertTrue(calendarTitle.waitForHittable(), "the calendar is on screen without asking for it")
        XCTAssertTrue(switcher.isHittable, "beside the list")
        XCTAssertLessThan(switcher.frame.maxX, calendarTitle.frame.minX, "the list on the left, as on the desktop")
        XCTAssertFalse(app.buttons["List"].exists, "and the bar has no pane to switch")

        calendarTitle.tap()
        XCTAssertTrue(app.buttons["Three days"].firstMatch.exists(within: Self.timeout))
        XCTAssertTrue(app.buttons["One day"].firstMatch.exists)
        XCTAssertFalse(app.buttons["Week"].exists, "seven columns are not offered in 400 points of height")
        calendarTitle.tap()

        showView("Inbox")
        XCTAssertFalse(app.buttons["Day peek"].exists, "the day under the list gives way to the calendar beside it")

        openPage("Trip notes")
    }

    // qa: IOS-81
    func testAPageAddedToTodayBesideTheCalendarLandsOnTheDayTheCalendarShows() throws {
        try requirePhone()
        launch()
        rotate(to: .landscapeLeft)
        XCTAssertTrue(visibleDays.waitForHittable())

        app.buttons["Next"].firstMatch.tap()
        quickAdd("Water the plants")

        let nextWeek = Calendar.current.dateComponents(
            [.year, .month, .day], from: Calendar.current.date(byAdding: .day, value: 7, to: Date())!)
        let expected = String(format: "%04d-%02d-%02d", nextWeek.year!, nextWeek.month!, nextWeek.day!)

        let isScheduled = NSPredicate { _, _ in self.scheduledStart(titled: "Water the plants") != nil }
        expectation(for: isScheduled, evaluatedWith: nil)
        waitForExpectations(timeout: Self.timeout)
        XCTAssertEqual(scheduledStart(titled: "Water the plants"), expected, "the day on the calendar, not today")
    }

    func testTheUprightPhoneShowsOnePaneAtATime() throws {
        try requirePhone()

        let switcher = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(switcher.waitForHittable())
        XCTAssertFalse(visibleDays.isHittable, "the calendar waits behind the bar's toggle")

        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(visibleDays.waitForHittable())
        XCTAssertFalse(switcher.isHittable, "and takes the whole screen when chosen")
        visibleDays.tap()
        XCTAssertTrue(app.buttons["Three days"].firstMatch.exists(within: Self.timeout))
        XCTAssertFalse(app.buttons["Week"].exists)
    }

    func testTheIPadShowsTheSidebarTheListAndTheCalendarAsThreePanels() throws {
        try requirePad()
        launch(with: ["Trip notes"])
        rotate(to: .landscapeLeft)
        try requireRoomForTheSidebar()

        XCTAssertTrue(sidebarInbox.waitForHittable(), "every view and folder is a sidebar")
        XCTAssertTrue(visibleDays.isHittable, "beside the calendar")
        XCTAssertFalse(app.buttons["Switch view"].exists, "with no menu to open a second copy of the sidebar")
        XCTAssertFalse(app.buttons["Calendar"].exists, "with no pane to switch to")

        sidebarInbox.tap()
        wait(until: { self.sidebarInbox.isSelected })
        assertRowExists("Trip notes", "the sidebar chooses what the list shows")

        let select = app.buttons["Select"].firstMatch
        XCTAssertLessThan(sidebarInbox.frame.maxX, select.frame.minX, "the list is beside the sidebar")
        XCTAssertLessThan(select.frame.maxX, visibleDays.frame.minX, "in the Mac's order")

        visibleDays.tap()
        XCTAssertTrue(app.buttons["Week"].firstMatch.exists(within: Self.timeout), "a week has the room here")
        visibleDays.tap()

        openPage("Trip notes")
        XCTAssertTrue(select.isHittable, "and the list stays beside it")
    }

    func testAnUprightIPadFoldsTheSidebarAndShowsOnlyAsManyDaysAsStayReadable() throws {
        try requirePad()
        launch(with: ["Trip notes"])

        XCTAssertTrue(app.buttons["Switch view"].firstMatch.waitForHittable(), "the views are behind the menu")
        let isSidebarShown = sidebarInbox.exists && sidebarInbox.isHittable
        XCTAssertFalse(isSidebarShown, "not in a sidebar that squeezes the days")

        visibleDays.tap()
        let hasRoomForAWeek = app.frame.width >= 1000
        let span = app.buttons[hasRoomForAWeek ? "Week" : "Three days"].firstMatch
        XCTAssertTrue(span.exists(within: Self.timeout))
        XCTAssertTrue(span.isSelected, "a week only where its columns hold a word")
        visibleDays.tap()

        rotate(to: .landscapeLeft)
        XCTAssertTrue(visibleDays.waitForHittable())
        rotate(to: .portrait)
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.waitForHittable(), "and it folds again once turned back")
    }

    func testTheIPadsSidebarSaysAFoldersCountWhetherOrNotItShows() throws {
        try requirePad()
        launch(inFolders: ["Errands": ["Buy stamps"], "Reading": ["Read the essay"]])
        rotate(to: .landscapeLeft)
        try requireRoomForTheSidebar()

        let errands = app.buttons["Errands, 1"].firstMatch
        XCTAssertTrue(errands.waitForHittable(), "said while another list is chosen, when it isn't drawn")
        errands.tap()
        wait(until: { errands.isSelected })
        XCTAssertTrue(app.buttons["Reading, 1"].firstMatch.exists, "and the others still say theirs")
    }

    func testNarrowingTheWindowKeepsTheOpenPageTheCalendarDayAndAHalfTypedLine() throws {
        try requirePad()
        launch(with: ["Trip notes"], animated: true)
        let switcher = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(switcher.waitForHittable())
        XCTAssertFalse(app.buttons["Calendar"].exists, "it starts in the split view")

        let thisWeek = visibleDays.label
        app.buttons["Next"].firstMatch.tap()
        let nextWeek = visibleDays.label
        XCTAssertNotEqual(nextWeek, thisWeek, "the calendar moved on")

        showView("Inbox")
        openPage("Trip notes")

        app.buttons["New page"].firstMatch.tap()
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        line.tap()
        line.typeText("Call the plumber")
        // The keyboard covers the window's resize handle.
        app.keyboards.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'keyboard'")).firstMatch.tap()

        resizeWindow(toWidth: 0.4)
        XCTAssertTrue(line.exists(within: Self.timeout))
        XCTAssertEqual(line.value as? String, "Call the plumber", "the half-typed line is still there")

        app.buttons["Cancel"].firstMatch.tap()
        let title = textInput("Title")
        XCTAssertTrue(title.exists(within: Self.timeout), "the page is still open")
        XCTAssertEqual(title.value as? String, "Trip notes")
        XCTAssertFalse(switcher.isHittable, "pushed over the list, in the phone's shell")

        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons["Calendar"].firstMatch.exists(within: Self.timeout), "the bar switches panes again")

        // Widened rather than switched to: the bar's Calendar button opens on today.
        dragWindowCorner(to: Self.fullScreenCorner)
        XCTAssertTrue(visibleDays.waitForHittable(), "the calendar is beside the list again")
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.waitForHittable(), "the sidebar stays folded")
        // The days follow the window's width as it settles.
        wait(until: { self.visibleDays.label == nextWeek })
    }

    private var visibleDays: XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch
    }

    private var sidebarInbox: XCUIElement {
        app.buttons.matching(NSPredicate(format: "label == 'Inbox' OR label BEGINSWITH 'Inbox, '")).firstMatch
    }

    private func requireRoomForTheSidebar() throws {
        try XCTSkipUnless(app.frame.width >= 1180, "an iPad mini folds its sidebar on its side too")
    }

    private func requirePhone() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "a phone's arrangement")
    }

    private func requirePad() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "an iPad's arrangement")
    }

    /// Turned back upright afterwards: the simulator keeps its orientation into the next test.
    private func rotate(to orientation: UIDeviceOrientation) {
        XCUIDevice.shared.orientation = orientation
        addTeardownBlock { @MainActor in XCUIDevice.shared.orientation = .portrait }
    }

    private static let fullScreenCorner = CGVector(dx: 1, dy: 1)

    /// Restored to the full screen after, since the system remembers a window's size across launches.
    private func resizeWindow(toWidth fraction: CGFloat) {
        dragWindowCorner(to: CGVector(dx: fraction, dy: 0.95))
        addTeardownBlock { @MainActor in self.dragWindowCorner(to: Self.fullScreenCorner) }
    }

    /// Drags the corner handle iPadOS draws on a windowed app to a point on the screen.
    private func dragWindowCorner(to point: CGVector) {
        let screen = XCUIApplication(bundleIdentifier: "com.apple.springboard").windows.firstMatch
        let handle = app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 1))
            .withOffset(CGVector(dx: -8, dy: -8))
        handle.press(forDuration: 0.6, thenDragTo: screen.coordinate(withNormalizedOffset: point))
    }
}
