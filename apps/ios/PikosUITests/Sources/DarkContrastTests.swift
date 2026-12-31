import XCTest

/// Text iOS draws for the app, read off the screen, mostly in dark: contrast the colour tokens' own tests can't see.
final class DarkContrastTests: PikosUITestCase {
    private static let dark = ["-pikos.theme", "dark"]
    private static let light = ["-pikos.theme", "light"]
    private static let readable = 4.5

    // qa: IOS-207
    func testTodayChosenInADatePickerReadsInDark() throws {
        launch(with: ["Pay the rent today"], arguments: Self.dark)
        assertRowExists("Pay the rent")
        openTheWhenSheet()
        // Opened to its full height, since late in a month today is below the sheet's edge.
        // A swipe while the sheet is still rising is lost.
        _ = app.navigationBars["When"].firstMatch.settledFrame()
        app.navigationBars["When"].firstMatch.swipeUp()
        try assertTodayReads("in the When sheet")
        app.navigationBars["When"].buttons["Done"].firstMatch.tap()

        app.buttons["Calendar"].firstMatch.tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch.tap()
        try assertTodayReads("in the calendar's panel")
    }

    // qa: IOS-208
    func testPlaceholdersReadInDark() throws {
        try assertPlaceholdersRead(in: Self.dark)
    }

    // qa: IOS-222
    func testPlaceholdersReadInLight() throws {
        try assertPlaceholdersRead(in: Self.light)
    }

    private func assertPlaceholdersRead(in theme: [String]) throws {
        launch(with: ["Pay the rent today"], arguments: theme)
        assertRowExists("Pay the rent")
        openTheWhenSheet()
        try assertReads(app.textFields["Type a date"].firstMatch)
        app.navigationBars["When"].buttons["Done"].firstMatch.tap()

        app.buttons["New page"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Add"].firstMatch.exists(within: Self.timeout))
        // Its middle leaves out the caret, which would count as its text.
        try assertReads(textInput("What needs doing?"), croppedToItsMiddle: true)
    }

    // qa: IOS-209
    func testAFilterInTheSearchFieldReadsInDark() throws {
        launch(inFolders: ["Work": ["Ship the build"]], arguments: Self.dark)
        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        app.buttons["Work"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Ship the build"].exists(within: Self.timeout))
        try assertReads(field.otherElements["Work"].firstMatch, croppedToItsMiddle: true)
    }

    // qa: IOS-210
    func testMoveToFolderIsDrawnOnTheAppsWarmDark() throws {
        launch(with: ["Buy stamps"], inFolders: ["Errands": []], arguments: Self.dark)
        showView("Inbox")
        assertRowExists("Buy stamps")
        row(titled: "Buy stamps").swipeLeft()
        app.buttons["Folder"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Move to folder"].exists(within: 5))
        let folder = app.buttons["Errands"].firstMatch
        XCTAssertTrue(folder.exists(within: 5))
        _ = folder.settledFrame()
        let list = app.collectionViews.containing(NSPredicate(format: "label == 'Errands'")).firstMatch

        try assertWarm(folder, "a folder's row")
        try assertWarm(list, "the list behind the rows")
    }

    // qa: IOS-211
    func testARowsTitleIsNotReadThroughANotice() throws {
        let others = (10...30).map { "Page \($0) has a title long enough to run across the screen" }
        launch(with: ["Page"] + others, arguments: Self.dark)
        app.buttons["Search"].firstMatch.tap()
        XCTAssertTrue(app.searchFields.firstMatch.exists(within: Self.timeout))
        app.searchFields.firstMatch.typeText("page")
        let result = app.buttons["Page"].firstMatch
        XCTAssertTrue(result.exists(within: Self.timeout))
        result.press(forDuration: 1.0)
        let today = app.buttons["Today"].firstMatch
        XCTAssertTrue(today.exists(within: Self.timeout))
        today.tap()

        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.exists(within: 5))
        let button = undo.settledFrame()
        let wordless = CGRect(x: button.minX - 108, y: button.midY - 20, width: 100, height: 40)
        XCTAssertLessThan(try textContrast(in: screen(croppedTo: wordless)), 1.1)
    }

    private func openTheWhenSheet() {
        app.buttons["When: Today"].firstMatch.tap()
        let pickADate = app.buttons["Pick a date…"].firstMatch
        XCTAssertTrue(pickADate.exists(within: 5))
        pickADate.tap()
    }

    private func assertTodayReads(_ place: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let today = app.datePickers.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Today'")).firstMatch
        XCTAssertTrue(today.exists(within: 5), "today is \(place)", file: file, line: line)
        try assertReads(today, croppedToItsMiddle: true, file: file, line: line)
    }

    private func assertReads(
        _ element: XCUIElement, croppedToItsMiddle: Bool = false, file: StaticString = #filePath, line: UInt = #line
    ) throws {
        XCTAssertTrue(element.exists(within: 5), file: file, line: line)
        _ = element.settledFrame()
        let contrast = try textContrast(in: element, croppedToItsMiddle: croppedToItsMiddle)

        XCTAssertGreaterThanOrEqual(contrast, Self.readable, "\(element.label)", file: file, line: line)
    }

    /// The system's dark greys lean blue, and the app's lean red.
    private func assertWarm(
        _ element: XCUIElement, _ name: String, file: StaticString = #filePath, line: UInt = #line
    ) throws {
        let ground = try ground(of: colorCounts(in: XCTUnwrap(element.screenshot().image.cgImage)))

        XCTAssertGreaterThan(ground[0], ground[2], "\(name) is \(ground)", file: file, line: line)
    }

    private func screen(croppedTo frame: CGRect) throws -> CGImage {
        let image = try XCTUnwrap(app.screenshot().image.cgImage)
        let scale = CGFloat(image.width) / app.frame.width

        return try XCTUnwrap(image.cropping(to: frame.applying(CGAffineTransform(scaleX: scale, y: scale))))
    }

    /// Cropping keeps what is around a filled shape from counting as its text.
    private func textContrast(in element: XCUIElement, croppedToItsMiddle: Bool) throws -> Double {
        var image = try XCTUnwrap(element.screenshot().image.cgImage)
        if croppedToItsMiddle {
            let bounds = CGRect(x: 0, y: 0, width: image.width, height: image.height)
            image = try XCTUnwrap(
                image.cropping(to: bounds.insetBy(dx: bounds.width * 0.25, dy: bounds.height * 0.25)))
        }

        return try textContrast(in: image)
    }

    /// The colour furthest from the ground is the text.
    private func textContrast(in image: CGImage) throws -> Double {
        let counts = try colorCounts(in: image)
        let ground = Self.luminance(try ground(of: counts))

        return counts.keys.map { color in
            let ink = Self.luminance(color)
            return (max(ink, ground) + 0.05) / (min(ink, ground) + 0.05)
        }.max() ?? 1
    }

    private func ground(of counts: [[UInt8]: Int]) throws -> [UInt8] {
        try XCTUnwrap(counts.max { $0.value < $1.value }?.key)
    }

    private func colorCounts(in image: CGImage) throws -> [[UInt8]: Int] {
        var pixels = [UInt8](repeating: 0, count: image.width * image.height * 4)
        let context = try XCTUnwrap(
            CGContext(
                data: &pixels, width: image.width, height: image.height, bitsPerComponent: 8,
                bytesPerRow: image.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))

        var counts: [[UInt8]: Int] = [:]
        for start in stride(from: 0, to: pixels.count, by: 4) {
            counts[Array(pixels[start..<start + 3]), default: 0] += 1
        }

        return counts
    }

    private static func luminance(_ color: [UInt8]) -> Double {
        let linear = color.map { channel -> Double in
            let value = Double(channel) / 255
            return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    }
}
