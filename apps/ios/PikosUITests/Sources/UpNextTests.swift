import XCTest

/// The day under the list: dragging pages onto it, and its blocks' menus.
final class UpNextTests: PikosUITestCase {
    // qa: IOS-12:2
    func testDraggingAPageOntoTheDayGivesItATime() {
        launch(with: ["Plan the offsite today"], animated: true)
        let title = app.collectionViews.staticTexts["Plan the offsite"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))

        XCTAssertFalse(app.buttons["Day peek"].exists, "Today is already the schedule, so the day rests out of sight")

        // Where the day has risen to by the time the finger arrives: it opens to six hours on lift.
        let window = app.windows.firstMatch.frame
        let playedBefore = playedFeedback()
        TouchPath(stops: [
            .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2),
            besideTheMenu(of: title),
            .init(point: CGPoint(x: window.width * 0.6, y: window.height * 0.8), hold: 0.8),
        ]).perform()

        XCTAssertTrue(
            app.buttons["Undo"].exists(within: 5), "the drop schedules the page and offers it back")
        XCTAssertEqual(playedFeedback(), playedBefore + ["light tap"], "and is felt once")
        XCTAssertTrue(app.staticTexts["Drop on an hour"].isGone(within: Self.timeout), "and the day settles back")
    }

    // qa: IOS-85
    func testDroppingATimedPageOnTheDaysAllDayRowMakesItAllDayToday() {
        launch(with: ["Call the bank today at 11:59pm"], animated: true)
        showView("Inbox")
        let title = app.collectionViews.staticTexts["Call the bank"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        let peek = app.buttons["Day peek"].firstMatch
        XCTAssertTrue(peek.exists(within: Self.timeout))
        XCTAssertFalse(app.descendants(matching: .any)["All day today"].exists, "the row waits for a lift")

        // The day is pinned to the bottom, so a lift moves its header up by the three added hours and the row.
        let addedHours: CGFloat = 3 * 40
        let allDayRow: CGFloat = 36
        let header = peek.settledFrame()
        let rowY = header.maxY - addedHours - allDayRow / 2
        TouchPath(stops: [
            .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2),
            besideTheMenu(of: title),
            .init(point: CGPoint(x: header.midX, y: rowY), hold: 0.8),
        ]).perform()

        XCTAssertTrue(
            app.staticTexts["“Call the bank” moved to today"].exists(within: 5),
            "the drop makes the page all-day today, where an hour would have named its time")
        XCTAssertTrue(
            app.descendants(matching: .any)["All day today"].firstMatch.isGone(within: Self.timeout), "and the day settles back")
    }

    // qa: IOS-141:2, IOS-166
    func testHoldingABlockInUpNextOpensTheMenuItHasOnTheCalendarAndItSaysOnceItIsDone() {
        launch(with: ["Call the bank today at \(soon)", "Water the fern today at \(soon)"])
        showView("Inbox")

        let playedBefore = playedFeedback()
        holdForMenu(upNextBlock("Call the bank"))
        XCTAssertTrue(app.buttons["Priority"].firstMatch.exists(within: 5), "a one-off block has the page's menu")
        XCTAssertEqual(playedFeedback(), playedBefore, "and the hold moved nothing")
        XCTAssertTrue(tapInMenu(app.buttons["Complete"].firstMatch))
        wait(until: { self.pageColumn("status", titled: "Call the bank") == "done" })
        let done = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Call the bank, ' AND label ENDSWITH ', done'"))
        XCTAssertTrue(done.firstMatch.exists(within: Self.timeout))
    }

    // qa: IOS-141:2
    func testARepeatingBlockInUpNextHasThePagesMenu() {
        launch(with: ["Standup every day at \(soon)"])
        showView("Inbox")
        let block = upNextBlock("Standup")
        let firstDay = scheduledStart(titled: "Standup")

        holdForMenu(block)
        XCTAssertTrue(app.buttons["Priority"].firstMatch.exists(within: 5), "the page's own menu")
        XCTAssertTrue(app.buttons["When"].firstMatch.exists)
        XCTAssertFalse(app.buttons["Move…"].exists)
        tapInMenu(app.buttons["Complete"].firstMatch)
        wait(until: { self.finished("Standup", on: firstDay) == "1" })
    }

    // qa: IOS-184
    func testARepeatingBlocksCheckboxInUpNextFinishesThatDate() {
        launch(with: ["Standup every day at \(soon)"])
        showView("Inbox")
        let block = upNextBlock("Standup")
        let firstDay = scheduledStart(titled: "Standup")

        let checkbox = CGVector(dx: 14, dy: 12)
        block.coordinate(withNormalizedOffset: .zero).withOffset(checkbox).tap()
        wait(until: { self.finished("Standup", on: firstDay) == "1" })
    }

    private func finished(_ title: String, on start: String?) -> String? {
        pageColumn(
            "(SELECT COUNT(*) FROM pages p WHERE p.title = pages.title AND p.status = 'done' AND p.scheduled_start = '\(start ?? "")')",
            titled: title)
    }

    func testTheDaySitsUnderEveryListButTheTwoThatAreTheSchedule() {
        showView("Inbox")
        XCTAssertTrue(app.buttons["Day peek"].exists(within: Self.timeout), "under the Inbox")
        showView("Upcoming")
        XCTAssertTrue(app.buttons["Day peek"].isGone(within: Self.timeout), "and not under Upcoming")
    }

    // qa: IOS-13
    /// A drag that ends anywhere but the day must not leave the day waiting for a drop.
    func testALiftedPageLetGoOverTheListLeavesTheDayAsItWas() {
        launch(with: ["Plan the offsite today"], animated: true)
        let title = app.collectionViews.staticTexts["Plan the offsite"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))

        let window = app.windows.firstMatch.frame
        TouchPath(stops: [
            .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2),
            besideTheMenu(of: title),
            .init(point: CGPoint(x: window.width * 0.6, y: window.height * 0.8), hold: 0.6),
            .init(point: CGPoint(x: window.width * 0.5, y: window.height * 0.35), hold: 0.5),
        ]).perform(whileDown: {
            XCTAssertTrue(app.staticTexts["Drop on an hour"].exists(within: 3), "the lift opens the day")
        })

        XCTAssertTrue(
            app.staticTexts["Drop on an hour"].isGone(within: Self.timeout), "the day stops waiting for a drop")
        XCTAssertFalse(app.buttons["Undo"].exists, "and nothing was scheduled")
        XCTAssertFalse(app.buttons["Tomorrow"].exists, "a drag, not a hold that opened the menu")
    }

    // qa: IOS-296
    func testADayThatCannotBeReadIsNotSaidToBeFree() {
        launch(with: ["Standup every day at 9am", "Order the paint"])
        showView("Inbox")
        assertRowExists("Order the paint")
        app.terminate()
        alterWorkspace("ALTER TABLE page_schedules RENAME TO page_schedules_away")
        app.launch()
        dismissTheFailure()
        showView("Inbox")

        XCTAssertTrue(app.staticTexts["Couldn’t load today"].exists(within: Self.timeout))
        XCTAssertFalse(app.staticTexts["Nothing scheduled today"].exists)
        alterWorkspace("ALTER TABLE page_schedules_away RENAME TO page_schedules")
        app.buttons["Try again"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Couldn’t load today"].isGone(within: Self.timeout))
    }

    // qa: IOS-299
    func testAllDayPagesLeftTodayAreCountedRatherThanSaidToBeNothing() {
        launch(with: ["Pay rent today", "Post the form today"])
        showView("Inbox")

        XCTAssertTrue(app.staticTexts["2 all-day pages today"].exists(within: Self.timeout))
    }

    /// A time later today that Up next has on screen, which shows three hours from this one.
    private var soon: String {
        let hour = Calendar.current.component(.hour, from: Date())
        let isLate = hour >= 22
        if isLate { return "11:30pm" }

        let next = hour + 1
        return next < 12 ? "\(next)am" : next == 12 ? "12pm" : "\(next - 12)pm"
    }

    private func upNextBlock(_ title: String) -> XCUIElement {
        let block = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", title)).firstMatch
        XCTAssertTrue(block.exists(within: Self.timeout), "Up next draws \(title)")
        return block
    }
}
