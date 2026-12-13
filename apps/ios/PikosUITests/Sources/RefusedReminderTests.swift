import XCTest

final class RefusedReminderTests: PikosUITestCase {
    override class var launchEnvironment: [String: String] { ["PIKOS_NOTIFICATIONS": "refused"] }

    // qa: IOS-198
    func testAPagesReminderSaysNotificationsAreOffAndLeadsToSettings() {
        launch(with: ["Dentist tomorrow 3pm"])
        openReminderSettings(fromChipSaying: "notifications off")
        let allow = app.descendants(matching: .any)["Allow notifications for Pikos"].firstMatch
        XCTAssertTrue(allow.exists(within: Self.timeout), "Settings opens on Reminders")

        app.navigationBars.buttons["Settings"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Appearance"].exists(within: Self.timeout), "back is the list of settings")
    }

    // qa: IOS-199
    func testAPagesReminderSaysRemindMeIsOffAndLeadsToIt() {
        launch(with: ["Dentist tomorrow 3pm"], arguments: ["-pikos.remindersEnabled", "NO"])
        openReminderSettings(fromChipSaying: "reminders off")
        XCTAssertTrue(app.switches["Remind me"].exists(within: Self.timeout), "Settings opens on Reminders")
    }

    private func openReminderSettings(fromChipSaying reason: String) {
        showView("Upcoming")
        openPage("Dentist")
        let chip = app.buttons.matching(
            NSPredicate(format: "label BEGINSWITH 'Reminders: ' AND label ENDSWITH %@", ", \(reason)")
        ).firstMatch
        XCTAssertTrue(chip.exists(within: Self.timeout), "the chip says \(reason)")
        chip.tap()

        let settings = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reminder settings'")).firstMatch
        XCTAssertTrue(settings.exists(within: Self.timeout), "its menu leads to Settings")
        settings.tap()
    }
}
