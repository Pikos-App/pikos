import XCTest

/// A reminder iOS delivers itself, answered from its banner while Pikos is in the background.
final class DeliveredReminderTests: PikosUITestCase {
    override class var launchEnvironment: [String: String] { ["PIKOS_NOTIFICATIONS": "system"] }

    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    // qa: IOS-344
    func testCompleteOnABannerTicksThePageAndPikosKeepsRunning() {
        let banner = bannerForAPageDueSoon("Water the ferns")

        holdForMenu(banner)
        XCTAssertTrue(tapInMenu(springboard.buttons["Complete"].firstMatch), "the banner offers Complete")

        wait(until: { self.pageColumn("status", titled: "Water the ferns") == "done" })
        assertPikosKeepsRunning()
        XCTAssertNotEqual(app.state, .runningForeground, "Complete opens nothing")
    }

    // qa: IOS-345
    func testTappingABannerOpensItsPageAndPikosKeepsRunning() {
        bannerForAPageDueSoon("Water the ferns").tap()

        let title = textInput("Title")
        XCTAssertTrue(title.exists(within: Self.timeout), "the page opens")
        XCTAssertEqual(title.value as? String, "Water the ferns")
        assertPikosKeepsRunning()
    }

    /// Adds a page whose reminder rings within 90 seconds, goes to the home screen and waits for it.
    private func bannerForAPageDueSoon(_ title: String) -> XCUIElement {
        launch(arguments: ["-pikos.defaultReminderMinutes", "0"])
        quickAdd("\(title) in 1 minute")
        let allow = springboard.alerts.buttons["Allow"].firstMatch
        if allow.exists(within: 5) { allow.tap() }
        assertRowExists(title)

        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: Self.timeout), "the app is put away")
        let banner = springboard.descendants(matching: .any)["NotificationShortLookView"].firstMatch
        XCTAssertTrue(banner.exists(within: 100), "the reminder arrives")

        return banner
    }

    /// iOS takes its picture of the app just after the banner is answered.
    private func assertPikosKeepsRunning() {
        XCTAssertFalse(app.wait(for: .notRunning, timeout: 10), "Pikos is still running")
    }
}
