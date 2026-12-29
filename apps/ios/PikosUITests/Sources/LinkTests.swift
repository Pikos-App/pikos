import XCTest

/// What opens the app somewhere in particular: links, widgets and the icon's quick actions.
final class LinkTests: PikosUITestCase {
    // qa: IOS-20
    func testAFocusLinkOpensThePageWithTheTimerRunning() throws {
        launch(with: ["Write the report today"])
        assertRowExists("Write the report")
        let id = try XCTUnwrap(pageId(titled: "Write the report"))

        // Through the system, as a widget's link arrives: `app.open` relaunches the app without the
        // test's workspace, where the page doesn't exist.
        XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: "pikos://page/\(id)?focus=1")))

        XCTAssertTrue(
            app.buttons["Stop timing"].exists(within: Self.timeout),
            "the widget's Focus button opens the page already timing")
    }

    // qa: IOS-41:2
    /// The List widget's own view at each home-screen size, through the debug widget gallery. A
    /// widget's frame grows to hold whatever spills out of it, so it is held to the gallery's size.
    func testEveryHomeScreenSizeOfTheListWidgetCutsALongTitleInsideItself() {
        app.terminate()
        app.launchArguments = ["-PikosWidgetGallery", "list-long"]
        app.launch()

        let sizes = [
            "systemSmall": CGSize(width: 158, height: 158),
            "systemMedium": CGSize(width: 338, height: 158),
            "systemLarge": CGSize(width: 338, height: 354),
        ]
        let longTitle = NSPredicate(format: "label CONTAINS %@", "Get three contractor quotes")
        for (family, size) in sizes {
            let widget = app.otherElements["\(family) widget"]
            XCTAssertTrue(widget.exists(within: Self.timeout), "the \(family) widget is drawn")

            let title = widget.descendants(matching: .any).matching(longTitle).firstMatch
            XCTAssertTrue(title.exists, "the \(family) widget shows the long title")
            let drawn = CGSize(width: widget.frame.width.rounded(), height: widget.frame.height.rounded())
            XCTAssertEqual(drawn, size, "nothing spills out of the \(family) widget")
            XCTAssertTrue(widget.frame.contains(title.frame), "the \(family) widget cuts the long title inside itself")
        }
    }

    // qa: IOS-116
    func testALinkThatOpensTheAppWinsOverTheViewLeftOff() throws {
        showView("Inbox")

        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: Self.timeout))
        app.terminate()
        app.open(try XCTUnwrap(URL(string: "pikos://today")))

        let switcher = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(switcher.exists(within: Self.timeout))
        let onToday = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == 'Today'"), object: switcher)
        XCTAssertEqual(XCTWaiter().wait(for: [onToday], timeout: Self.timeout), .completed)
    }

    // qa: IOS-175
    /// The link a folder's List widget opens, with Pikos already open and while it is still opening.
    func testAFoldersLinkOpensThatFolder() throws {
        launch(inFolders: ["Errands": ["Buy stamps"]])
        showView("Errands")
        assertRowExists("Buy stamps")
        let id = try XCTUnwrap(pageColumn("folder_id", titled: "Buy stamps"))
        let link = try XCTUnwrap(URL(string: "pikos://folder/\(id)"))
        let switcher = app.buttons["Switch view"].firstMatch
        let onErrands = NSPredicate(format: "value == 'Errands'")

        showView("Inbox")
        XCUIDevice.shared.system.open(link)
        wait(for: [expectation(for: onErrands, evaluatedWith: switcher)], timeout: Self.timeout)

        app.terminate()
        app.launchEnvironment["PIKOS_OPEN_DELAY_MS"] = "8000"
        app.launch()
        XCUIDevice.shared.system.open(link)
        wait(for: [expectation(for: onErrands, evaluatedWith: switcher)], timeout: Self.timeout)
        assertRowExists("Buy stamps")
    }

    // qa: IOS-176
    func testALinkToAFolderThatIsGoneSaysSo() throws {
        launch()
        XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: "pikos://folder/\(UUID().uuidString)")))

        XCTAssertTrue(app.staticTexts["That folder no longer exists."].exists(within: Self.timeout))
    }

    // qa: IOS-42
    /// The link New Page's control opens when its words are set to `#home`.
    func testTheNewPageControlsLinkOpensQuickAddHoldingItsWordsAndALineTypedAfterLands() throws {
        var link = URLComponents(string: "pikos://quick-add")!
        link.queryItems = [URLQueryItem(name: "text", value: "#home ")]
        app.open(try XCTUnwrap(link.url))

        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout), "quick add opens")
        XCTAssertEqual(input.value as? String, "#home ", "holding the control's words")
        input.typeText("Fix the sink today")
        app.buttons["Add"].firstMatch.tap()

        assertRowExists("Fix the sink", "the line typed after the words lands, titled without the tag")
        let tagged = expectation(
            for: NSPredicate { _, _ in self.storedTags(titled: "Fix the sink") == "home" }, evaluatedWith: nil)
        wait(for: [tagged], timeout: 5)
    }

    // qa: IOS-73
    /// The link the List widget's add button opens on Today.
    func testALinkNamingADayOpensQuickAddOnThatDayWithNothingTyped() throws {
        var link = URLComponents(string: "pikos://quick-add")!
        link.queryItems = [URLQueryItem(name: "text", value: "today ")]
        app.open(try XCTUnwrap(link.url))

        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout), "quick add opens")
        XCTAssertTrue(app.buttons["When: Today"].exists(within: 5), "on today")
        XCTAssertTrue((input.value as? String ?? "").isEmpty, "with nothing typed")
    }

    // qa: IOS-107
    func testTheIconsQuickActionsOpenQuickAddSearchAndABlankPage() {
        app.buttons["Switch view"].firstMatch.tap()
        app.buttons["Settings"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Settings"].exists(within: Self.timeout))

        chooseQuickAction("Quick Add")
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout), "quick add takes the place of Settings")

        chooseQuickAction("Search")
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.exists(within: Self.timeout))
        XCTAssertTrue(line.isGone(within: Self.timeout), "with no sheet left over search")

        chooseQuickAction("New Page")
        let title = textInput("Title")
        XCTAssertTrue(title.exists(within: Self.timeout), "a blank page opens")
        let focused = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: title)
        XCTAssertEqual(XCTWaiter().wait(for: [focused], timeout: Self.timeout), .completed, "ready for its title")
        title.typeText("Garden plan")
        app.navigationBars.buttons.firstMatch.tap()
        showView("Inbox")
        assertRowExists("Garden plan")
    }

    // qa: IOS-108
    func testAQuickActionLaunchesTheAppWhenItWasNotRunning() {
        app.terminate()

        chooseQuickAction("Quick Add")

        XCTAssertTrue(textInput("What needs doing?").exists(within: Self.timeout))
    }

    /// Hold the app's icon on the home screen and tap one of the items it offers.
    private func chooseQuickAction(_ name: String) {
        XCUIDevice.shared.press(.home)
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        // Until the home screen has settled, an icon on its first page can't be touched either.
        var found = appIcon(in: springboard, timeout: 3)
        if found == nil {
            springboard.swipeLeft()
            found = appIcon(in: springboard, timeout: Self.timeout)
        }
        guard let icon = found else {
            XCTFail("the app is on neither of the first two pages")
            return
        }
        holdForMenu(icon)

        XCTAssertTrue(tapInMenu(springboard.buttons[name].firstMatch), "the icon offers \(name)")
    }

    /// The app's icon on the page of the home screen in view. A widget another test left there goes by
    /// the app's name too, and says it is one only while its page is in view.
    private func appIcon(in springboard: XCUIApplication, timeout: TimeInterval) -> XCUIElement? {
        let named = springboard.icons.matching(identifier: "Pikos Dev")
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            let icon = named.allElementsBoundByIndex.first { $0.isHittable && $0.value as? String != "Widget" }
            if let icon { return icon }

            Thread.sleep(forTimeInterval: 0.2)
        } while Date() < deadline

        return nil
    }
}
