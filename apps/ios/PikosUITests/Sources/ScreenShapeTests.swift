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
        hideKeyboard()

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

    // qa: IOS-275
    func testNarrowingAndWideningTheWindowKeepsAPagesSheetAndAHalfTypedTag() throws {
        try requirePad()
        launch(with: ["Trip notes today"], animated: true)
        openPage("Trip notes")

        app.buttons["Tags: No tags"].firstMatch.tap()
        let tag = app.textFields["Add a tag"].firstMatch
        XCTAssertTrue(tag.exists(within: Self.timeout))
        tag.typeText("hol")
        hideKeyboard()

        resizeWindow(toWidth: 0.4)
        XCTAssertTrue(tag.exists(within: Self.timeout), "the sheet is still up")
        XCTAssertEqual(tag.value as? String, "hol", "with the half-typed tag")
        XCTAssertEqual(storedTags(titled: "Trip notes") ?? "", "", "which nothing has saved early")

        dragWindowCorner(to: Self.fullScreenCorner)
        XCTAssertTrue(tag.exists(within: Self.timeout), "and still up once widened")
        XCTAssertEqual(tag.value as? String, "hol")

        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout), "over the page it was opened from")
        wait(until: { self.storedTags(titled: "Trip notes") == "hol" })
    }

    // qa: IOS-276
    func testNarrowingAndWideningTheWindowKeepsAHalfTypedSearch() throws {
        try requirePad()
        launch(with: ["Trip notes", "Pay rent"], animated: true)

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("trip")
        let result = app.buttons["Trip notes"].firstMatch
        XCTAssertTrue(result.exists(within: Self.timeout))
        hideKeyboard()

        resizeWindow(toWidth: 0.4)
        XCTAssertTrue(field.exists(within: Self.timeout), "search is still open")
        XCTAssertEqual(field.value as? String, "trip", "with its words")
        XCTAssertTrue(result.waitForHittable(), "and what they found")

        dragWindowCorner(to: Self.fullScreenCorner)
        XCTAssertTrue(field.exists(within: Self.timeout))
        XCTAssertEqual(field.value as? String, "trip")

        app.navigationBars.buttons["Back"].firstMatch.tap()
        app.buttons["Search"].firstMatch.tap()
        XCTAssertTrue(field.exists(within: Self.timeout))
        XCTAssertNotEqual(field.value as? String, "trip", "and opened again it starts empty")
    }

    // qa: IOS-277
    func testNarrowingTheWindowKeepsTheSelectedPagesAndDoneBringsTheBarBack() throws {
        try requirePad()
        launch(with: ["Trip notes today", "Pay rent today"], animated: true)
        assertRowExists("Trip notes")
        select(["Trip notes", "Pay rent"])
        XCTAssertTrue(app.staticTexts["2 selected"].exists(within: Self.timeout))

        resizeWindow(toWidth: 0.4)
        XCTAssertTrue(app.staticTexts["2 selected"].exists(within: Self.timeout), "both are still selected")

        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(app.buttons["New page"].firstMatch.waitForHittable(), "and the bar comes back")
    }

    func testWordsTypedInAPageJustBeforeTheWindowNarrowsAreKept() throws {
        try requirePad()
        launch(with: ["Trip notes today"], animated: true)
        openPage("Trip notes")
        tapIntoBody()
        app.typeText("Pack the blue tent")
        hideKeyboard()

        resizeWindow(toWidth: 0.4)
        let words = app.webViews.staticTexts["Pack the blue tent"].firstMatch
        XCTAssertTrue(words.exists(within: Self.timeout), "the page shows them")
        wait(until: { self.storedBody(titled: "Trip notes")?.contains("Pack the blue tent") == true })
    }

    // qa: IOS-278
    func testAWindowsCloseAndResizeDotsCoverNoControl() throws {
        try requirePad()
        launch(with: ["Trip notes today"], animated: true)
        rotate(to: .landscapeLeft)
        let hasSidebar = app.frame.width >= 1300
        let dots = CGSize(width: 60, height: 48)

        if hasSidebar {
            resizeWindow(toWidth: 0.95)
            let today = app.buttons.matching(NSPredicate(format: "label == 'Today' OR label BEGINSWITH 'Today, '")).firstMatch
            XCTAssertTrue(today.waitForHittable())
            XCTAssertGreaterThan(today.settledFrame().minY - windowFrame.minY, dots.height, "the sidebar starts below them")
        }

        resizeWindow(toWidth: 0.4)
        let switcher = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(switcher.waitForHittable())
        XCTAssertGreaterThan(switcher.settledFrame().minX - windowFrame.minX, dots.width, "the list's title starts beside them")

        switcher.tap()
        XCTAssertTrue(sidebarInbox.waitForHittable())
        let today = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Today, '")).firstMatch
        XCTAssertGreaterThan(today.settledFrame().minY - windowFrame.minY, dots.height, "and the menu starts below them")
        app.buttons["Close menu"].firstMatch.tap()

        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(visibleDays.waitForHittable())
        XCTAssertGreaterThan(visibleDays.settledFrame().minX - windowFrame.minX, dots.width, "as the calendar's title does")
    }

    // qa: IOS-281
    func testARowDraggedOntoAnHourOfTheIPadsCalendarIsScheduledThere() throws {
        try requirePad()
        launch(with: ["Plan the offsite"], animated: true)
        showView("Inbox")
        let title = app.collectionViews.staticTexts["Plan the offsite"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        let row = title.settledFrame()
        let hour = CGPoint(x: visibleDays.settledFrame().minX + 100, y: windowFrame.height * 0.5)

        TouchPath(stops: [
            .init(point: CGPoint(x: row.midX, y: row.midY), hold: 1.2),
            .init(point: hour, hold: 0.8),
        ]).perform()

        XCTAssertTrue(app.buttons["Undo"].firstMatch.exists(within: 5), "the drop offers itself back")
        let hasAnHour = scheduledStart(titled: "Plan the offsite")?.contains("T") == true
        XCTAssertTrue(hasAnHour, "and the page took a time")
        let blocks = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Plan the offsite'"))
        let isWhereItWasLetGo = blocks.allElementsBoundByIndex.contains {
            $0.frame.height < 100 && $0.frame.insetBy(dx: 0, dy: -16).contains(hour)
        }
        XCTAssertTrue(isWhereItWasLetGo, "where it was let go")
    }

    // qa: IOS-282
    func testHoldingADraggedRowOverTheFoldedSidebarsButtonOpensItToDropOnAFolder() throws {
        try requirePad()
        launch(with: ["Plan the offsite"], inFolders: ["Work": ["Send the invoice"]], animated: true)
        showView("Inbox")
        let title = app.collectionViews.staticTexts["Plan the offsite"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        let row = title.settledFrame()
        let switcher = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(switcher.isHittable, "the sidebar is folded")
        let button = switcher.settledFrame()

        switcher.tap()
        let work = app.buttons["Work, 1"].firstMatch
        XCTAssertTrue(work.waitForHittable())
        let folder = work.settledFrame()
        app.buttons["Close menu"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(work.isGone(within: Self.timeout))

        TouchPath(stops: [
            .init(point: CGPoint(x: row.midX, y: row.midY), hold: 1.2),
            .init(point: CGPoint(x: button.midX, y: button.midY), hold: 2.5),
            .init(point: CGPoint(x: folder.midX, y: folder.midY), hold: 0.8),
        ]).perform()

        wait(until: { self.folderName(titled: "Plan the offsite") == "Work" })
        XCTAssertTrue(work.isGone(within: Self.timeout), "and the menu closes behind it")
    }

    private var windowFrame: CGRect { app.windows.firstMatch.frame }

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

    /// The keyboard covers the window's resize handle.
    private func hideKeyboard() {
        app.keyboards.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'keyboard'")).firstMatch.tap()
    }

    /// Drags the corner handle iPadOS draws on a windowed app to a point on the screen.
    private func dragWindowCorner(to point: CGVector) {
        let screen = XCUIApplication(bundleIdentifier: "com.apple.springboard").windows.firstMatch
        let handle = app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 1))
            .withOffset(CGVector(dx: -8, dy: -8))
        handle.press(forDuration: 0.6, thenDragTo: screen.coordinate(withNormalizedOffset: point))
    }
}
