import XCTest

/// A hardware keyboard's keys, on an iPhone as on an iPad, each pressed as a person would and checked by what it opens.
final class HardwareKeyboardTests: PikosUITestCase {
    // qa: IOS-109:2
    func testCommandNOpensQuickAddWhichCommandReturnAddsAndEscapeCancels() {
        attachKeyboard()
        app.typeKey("n", modifierFlags: .command)
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout), "⌘N opens quick add")

        line.typeText("Trip notes")
        pressCommandReturn()
        XCTAssertTrue(line.isGone(within: Self.timeout), "⌘Return adds and closes")
        showView("Inbox")
        assertRowExists("Trip notes")

        app.typeKey("n", modifierFlags: .command)
        XCTAssertTrue(line.exists(within: Self.timeout))
        line.typeText("Never mind")
        pressEscape()
        XCTAssertTrue(line.isGone(within: Self.timeout), "Escape cancels")
        XCTAssertFalse(app.staticTexts["Never mind"].exists, "and adds nothing")
    }

    // qa: IOS-109:2
    func testCommandReturnAddsFromTheBodyWithWhatWasWrittenThere() {
        attachKeyboard()
        app.typeKey("n", modifierFlags: .command)
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        line.typeText("Trip notes")

        let body = app.webViews.firstMatch
        tapIntoBody()
        XCTAssertTrue(app.buttons["Bold"].firstMatch.exists(within: Self.timeout), "the body has the keyboard")
        app.typeKey("b", modifierFlags: .command)
        wait(until: { self.app.buttons["Bold"].firstMatch.isSelected })
        body.typeText("Pack the tent")
        pressCommandReturn()

        XCTAssertTrue(line.isGone(within: Self.timeout), "⌘Return adds from the body")
        showView("Inbox")
        app.collectionViews.staticTexts["Trip notes"].firstMatch.tap()
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the tent"].exists(within: Self.timeout),
            "with the words typed just before it")
    }

    // qa: IOS-110:2
    func testCommandKSearchesAndCommandBracketGoesBack() {
        attachKeyboard()
        app.typeKey("k", modifierFlags: .command)
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout), "⌘K opens search")

        app.typeKey("[", modifierFlags: .command)
        XCTAssertTrue(field.isGone(within: Self.timeout), "⌘[ leaves it")
    }

    // qa: IOS-110:2
    func testCommandBracketGoesBackFromAPageAndCommandWClosesIt() {
        launch(with: ["Trip notes"])
        attachKeyboard()
        showView("Inbox")
        let row = app.collectionViews.staticTexts["Trip notes"].firstMatch
        let title = textInput("Title")

        for key in ["[", "w"] {
            XCTAssertTrue(row.exists(within: Self.timeout))
            row.tap()
            XCTAssertTrue(title.exists(within: Self.timeout))
            let body = app.webViews.firstMatch
            tapIntoBody()
            XCTAssertTrue(app.buttons["Bold"].firstMatch.exists(within: Self.timeout), "writing in the page")
            app.typeText("Pack")
            XCTAssertTrue(app.buttons["Bold"].firstMatch.exists, "and the bar stays once typing starts")

            app.typeKey(key, modifierFlags: .command)
            XCTAssertTrue(body.isGone(within: Self.timeout), "⌘\(key) leaves the page")
        }
    }

    // qa: IOS-111
    func testCommandCommaOpensSettingsWhichKeepsOtherKeysOutUntilEscape() {
        attachKeyboard()
        app.typeKey(",", modifierFlags: .command)
        let settings = app.navigationBars["Settings"].firstMatch
        XCTAssertTrue(settings.exists(within: Self.timeout), "⌘, opens settings")

        app.typeKey("k", modifierFlags: .command)
        pressEscape()
        XCTAssertTrue(settings.isGone(within: Self.timeout), "Escape closes it")
        XCTAssertFalse(app.searchFields.firstMatch.exists, "with no search opened under it")
    }

    // qa: IOS-279
    func testTabNestsAListItemAndCommandBAndIFormatWhatIsTypedInAPage() {
        launch(with: ["Trip notes"])
        attachKeyboard()
        showView("Inbox")
        app.collectionViews.staticTexts["Trip notes"].firstMatch.tap()
        tapIntoBody()
        let bold = app.buttons["Bold"].firstMatch
        let italic = app.buttons["Italic"].firstMatch
        XCTAssertTrue(bold.exists(within: Self.timeout), "the body has the keyboard")

        app.typeText("- Tent\nPegs")
        let item = app.webViews.firstMatch.staticTexts["Pegs"].firstMatch
        XCTAssertTrue(item.exists(within: Self.timeout))
        let margin = item.frame.minX
        app.typeKey(.tab, modifierFlags: [])
        wait(until: { item.frame.minX > margin + 10 })
        app.typeKey(.tab, modifierFlags: .shift)
        wait(until: { abs(item.frame.minX - margin) < 1 })

        for (key, button) in [("b", bold), ("i", italic)] {
            app.typeKey(key, modifierFlags: .command)
            wait(until: { button.isSelected })
            app.typeKey(key, modifierFlags: .command)
            wait(until: { !button.isSelected })
        }
    }

    // qa: IOS-280
    /// The list shown while ⌘ is held and the menu bar are built from the same commands, and only the
    /// menu bar opens in a simulator.
    func testTheMenuBarNamesTheMainActionsAndTheirKeys() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "an iPad's menu bar")
        guard #available(iOS 26.0, *) else { throw XCTSkip("no menu bar before iPadOS 26") }
        launch(with: ["Trip notes"])
        attachKeyboard()
        showView("Inbox")
        app.collectionViews.staticTexts["Trip notes"].firstMatch.tap()
        tapIntoBody()
        let bold = app.buttons["Bold"].firstMatch
        XCTAssertTrue(bold.exists(within: Self.timeout), "the body has the keyboard")

        let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.001))
        top.press(forDuration: 0.05, thenDragTo: top.withOffset(CGVector(dx: 0, dy: 60)))
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let menus = [
            ("Pikos Dev", [("Settings…", ",")]),
            ("File", [("New Page", "n"), ("Close Page", "w")]),
            ("View", [("Search…", "k"), ("Back", "[")]),
            ("Format", [("Bold", "b"), ("Italic", "i"), ("Underline", "u"), ("Strikethrough", "s"), ("Inline Code", "e")]),
        ]
        for (menu, items) in menus {
            let title = system.buttons[menu].firstMatch
            XCTAssertTrue(title.exists(within: Self.timeout), "the menu bar has \(menu)")
            title.tap()
            for (name, key) in items {
                XCTAssertTrue(
                    menuItem(name, key: key, in: system).exists(within: Self.timeout), "\(menu) lists \(name) with its key")
            }
        }

        menuItem("Bold", key: "b", in: system).tap()
        wait(until: { bold.isSelected })
    }

    private func menuItem(_ name: String, key: String, in system: XCUIApplication) -> XCUIElement {
        let isNamedWithKey = NSPredicate(
            format: "label BEGINSWITH %@ AND label ENDSWITH[c] %@ AND enabled == true", "\(name),", " \(key)")
        return system.buttons.matching(isNamedWithKey).firstMatch
    }

    // qa: IOS-197
    func testUndoTakesBackTypingInTheLineAndRedoBringsItBackColouredAndRead() throws {
        attachKeyboard()
        app.typeKey("n", modifierFlags: .command)
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        let typed = "Fix the sink tomorrow"
        line.typeText(typed)
        let readDay = app.buttons["When: Tomorrow"].firstMatch
        XCTAssertTrue(readDay.exists(within: 5), "the typed day is read")
        let typedWidth = try coloredWidth(of: line)
        XCTAssertGreaterThan(typedWidth, 40, "and coloured")

        // iOS sometimes undoes two quick key presses as one, so the number of undos varies.
        var undos = 0
        var left = typed
        while left.count > "Fix the sink".count, undos < typed.count {
            app.typeKey("z", modifierFlags: .command)
            undos += 1
            left = line.value as? String ?? ""
        }
        XCTAssertTrue(!left.isEmpty && "Fix the sink".hasPrefix(left), "undo takes the letters back, leaving “\(left)”")
        XCTAssertTrue(readDay.isGone(within: 5), "the day goes with them")
        XCTAssertLessThan(try coloredWidth(of: line), 10, "and leaves no colour behind")

        for _ in 0..<undos { app.typeKey("z", modifierFlags: [.command, .shift]) }
        XCTAssertEqual(line.value as? String, typed, "redo brings the letters back")
        XCTAssertTrue(readDay.exists(within: 5), "and the day with them")
        XCTAssertEqual(Double(try coloredWidth(of: line)), Double(typedWidth), accuracy: 5, "in its colour")
    }

    /// How many points across an element have the colour a read day is written in. The caret is that
    /// colour too, and is only a couple of points wide.
    private func coloredWidth(of element: XCUIElement) throws -> Int {
        let image = element.screenshot().image
        let pixels = try XCTUnwrap(image.cgImage)
        let (width, height) = (pixels.width, pixels.height)
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        let context = try XCTUnwrap(
            CGContext(
                data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(pixels, in: CGRect(x: 0, y: 0, width: width, height: height))

        let columns = (0..<width).filter { x in
            (0..<height).contains { y in
                let pixel = (y * width + x) * 4
                return Int(bytes[pixel + 1]) > Int(bytes[pixel]) + 40
            }
        }

        return columns.count / Int(image.scale)
    }

    /// The simulator attaches its keyboard on the first keys a test presses in a launch, and those
    /// reach the app without their modifiers, so press one until it's answered.
    private func attachKeyboard() {
        XCTAssertTrue(app.buttons["New page"].firstMatch.waitForHittable(), "the shell is ready for keys")
        let settings = app.navigationBars["Settings"].firstMatch
        for _ in 0..<4 {
            app.typeKey(",", modifierFlags: .command)
            if settings.exists(within: 3) { break }
        }
        settings.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(settings.isGone(within: Self.timeout), "the keyboard is attached")
    }

    /// ⌘. is Escape to iPadOS and reaches the app as that key, where XCTest's own `.escape` never
    /// arrives.
    private func pressEscape() {
        app.typeKey(".", modifierFlags: .command)
    }

    /// `"\n"` rather than `.return`, which XCTest sends as Control-C.
    private func pressCommandReturn() {
        app.typeKey("\n", modifierFlags: .command)
    }
}
