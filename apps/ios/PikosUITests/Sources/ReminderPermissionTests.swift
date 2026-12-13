import XCTest

final class ReminderPermissionTests: PikosUITestCase {
    override class var launchEnvironment: [String: String] { ["PIKOS_NOTIFICATIONS": "unasked"] }

    private var offer: XCUIElement { app.staticTexts["Reminders can ring here"].firstMatch }

    // qa: IOS-190
    func testAFirstLaunchAsksNothingAndGivingAPageATimeAsksToSendNotifications() {
        openReminderSettings()
        XCTAssertTrue(
            app.buttons["Allow notifications"].exists(within: Self.timeout), "the welcome pages' dates ask nothing")
        closeSettings()
        XCTAssertFalse(offer.exists, "and offer nothing")

        quickAdd("Dentist tomorrow 3pm")

        openReminderSettings()
        XCTAssertTrue(app.staticTexts["Next"].exists(within: Self.timeout), "it was asked, so reminders are planned")
        XCTAssertFalse(app.buttons["Allow notifications"].exists)
    }

    // qa: IOS-191
    func testRemindersThatArrivedByThemselvesWaitForAllowOnTheNotice() {
        launchWithAReminderNobodySetHere()
        XCTAssertTrue(offer.exists(within: Self.timeout), "the notice offers, over the system's prompt")

        openReminderSettings()
        XCTAssertTrue(app.buttons["Allow notifications"].exists(within: Self.timeout), "nothing has asked yet")
        closeSettings()

        app.buttons["Allow"].firstMatch.tap()
        XCTAssertTrue(offer.isGone(within: Self.timeout))
        openReminderSettings()
        XCTAssertTrue(app.staticTexts["Next"].exists(within: Self.timeout), "Allow asked and planned them")
    }

    // qa: IOS-192
    func testClosingTheReminderNoticeIsRemembered() {
        launchWithAReminderNobodySetHere()
        XCTAssertTrue(offer.exists(within: Self.timeout))
        app.buttons["Close"].firstMatch.tap()
        XCTAssertTrue(offer.isGone(within: Self.timeout))

        app.terminate()
        app.launch()

        showView("Upcoming")
        assertRowExists("Dentist")
        XCTAssertFalse(offer.exists(within: 5), "closed is an answer")
    }

    /// The second launch finds the first's page already there, as one that came by sync is.
    private func launchWithAReminderNobodySetHere() {
        launch(with: ["Dentist tomorrow 3pm"])
        showView("Upcoming")
        assertRowExists("Dentist")
        endInBackgroundAndRelaunch()
    }

    private func openReminderSettings() {
        let menu = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(menu.exists(within: Self.timeout), "the list is up")
        menu.tap()
        app.buttons["Settings"].firstMatch.tap()
        let reminders = app.collectionViews.buttons["Reminders"].firstMatch
        XCTAssertTrue(reminders.exists(within: Self.timeout), "Settings lists Reminders")
        reminders.tap()
    }

    private func closeSettings() {
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["Done"].firstMatch.tap()
    }
}
