import XCTest

/// How long each way of starting a page keeps a person from typing. The app times its own share, from
/// the tap reaching it, or its launch, to a line that takes letters; iOS's part comes before that.
///
/// The better of two tries is held to a limit about a third over what was measured 2026-12-29 with two
/// simulators running, as the full gate runs them. Alone they are faster, and repeat to within 50 ms.
/// Being watched by XCTest slows a launch too: a plain one takes letters in 0.7 to 0.9 s.
final class StartingAPageTests: PikosUITestCase {
    /// The icon, a link and the share sheet start Pikos without the test's own workspace.
    override class var usesAppGroup: Bool { true }
    /// A person waits out the animations too.
    override class var alwaysAnimated: Bool { true }

    private static let tries = 2

    // qa: IOS-271:6
    func testTheNewPageButtonTakesLettersInTime() {
        launch()
        hold("the New page button", to: 260) {
            app.buttons["New page"].firstMatch.tap()
        } leave: {
            cancelQuickAdd()
        }
    }

    // qa: IOS-271:6
    func testTheIconsQuickAddTakesLettersInTime() {
        launch()
        hold("the icon's Quick Add, Pikos closed", to: 1500) {
            app.terminate()
            chooseQuickAction("Quick Add")
        } leave: {
            cancelQuickAdd()
        }
    }

    // qa: IOS-271:6
    func testTheIconsNewPageTakesLettersInTime() {
        launch()
        hold("the icon's New Page, Pikos closed", to: 2700) {
            app.terminate()
            chooseQuickAction("New Page")
        }
    }

    // qa: IOS-271:6
    func testTheNewPageControlsLinkTakesLettersInTime() throws {
        launch()
        let link = try XCTUnwrap(URL(string: "pikos://quick-add"))
        hold("the New Page control's link, Pikos closed", to: 1650) {
            app.terminate()
            XCUIDevice.shared.system.open(link)
        } leave: {
            cancelQuickAdd()
        }
    }

    // qa: IOS-271:6
    func testALockScreenWidgetAndThenNewPageTakesLettersInTime() throws {
        launch()
        let link = try XCTUnwrap(URL(string: "pikos://today"))
        hold("a Lock Screen widget's link then New page, Pikos closed", to: 850) {
            app.terminate()
            XCUIDevice.shared.system.open(link)
            let add = app.buttons["New page"].firstMatch
            XCTAssertTrue(add.exists(within: Self.timeout), "the list is up")
            add.tap()
        } leave: {
            cancelQuickAdd()
        }
    }

    // qa: IOS-271:6
    /// Shares the page Safari shows when a server doesn't answer, which needs no network.
    func testSaveToPikosIsReadyInTime() throws {
        launch()
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        let link = try XCTUnwrap(URL(string: "http://localhost:47113/bread"))
        let title = safari.descendants(matching: .any).matching(NSPredicate(format: "label == 'Title'")).firstMatch

        hold("Save to Pikos in the share sheet", to: 400, recordedAs: "open Save to Pikos") {
            // Its share sheet stays up after Save to Pikos closes.
            safari.terminate()
            XCUIDevice.shared.system.open(link)
            let more = safari.buttons["MoreMenuButton"].firstMatch
            XCTAssertTrue(more.waitForHittable(), "Safari is up")
            more.tap()
            let share = safari.buttons["ShareButton"].firstMatch
            XCTAssertTrue(share.exists(within: Self.timeout), "Safari can share the page")
            share.tap()
            let pikos = safari.cells["Pikos Dev"].firstMatch
            XCTAssertTrue(pikos.exists(within: Self.timeout), "the share sheet offers Pikos")
            pikos.tap()
            XCTAssertTrue(title.exists(within: Self.timeout), "Save to Pikos opens")
        } leave: {
            title.tap()
            title.typeText("!")
            XCTAssertTrue((title.value as? String ?? "").contains("!"), "its title takes letters")
            safari.navigationBars["Save to Pikos"].buttons["Cancel"].tap()
            XCTAssertTrue(title.isGone(within: Self.timeout))
        }
    }

    /// `start` runs with an empty record of waits each time, and the best wait is held to `limit`.
    private func hold(
        _ way: String, to limit: Int, recordedAs name: String = "start a page", file: StaticString = #filePath,
        line: UInt = #line, by start: () -> Void, leave: () -> Void = {}
    ) {
        var waits: [Int] = []
        for _ in 0..<Self.tries {
            XCTAssertNoThrow(try Data().write(to: waitsFile), file: file, line: line)
            start()
            wait(until: { self.recordedWait(name) != nil })
            guard let ms = recordedWait(name) else { return }

            waits.append(ms)
            leave()
        }

        print("WAIT \(way): \(waits) ms")
        XCTAssertLessThanOrEqual(waits.min() ?? .max, limit, "\(way) took \(waits) ms", file: file, line: line)
    }

    private func cancelQuickAdd() {
        let cancel = app.buttons["Cancel"].firstMatch
        cancel.tap()
        XCTAssertTrue(cancel.isGone(within: Self.timeout))
    }

    private var waitsFile: URL { workspaceDirectory.appendingPathComponent("waited.txt") }

    private func recordedWait(_ name: String) -> Int? {
        let lines = (workspaceText(in: "waited.txt") ?? "").split(separator: "\n")
        return lines.first { $0.hasPrefix(name + " ") }?.split(separator: " ").last.flatMap { Int($0) }
    }
}
