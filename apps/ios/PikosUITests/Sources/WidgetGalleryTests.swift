import XCTest

/// The widgets' own views, through the app's debug widget gallery.
final class WidgetGalleryTests: PikosUITestCase {
    // qa: IOS-172
    func testAnUrgentPagesCheckboxIsVioletRatherThanTheOverdueRed() throws {
        openGallery("list")

        let urgent = app.otherElements["systemSmall widget"].firstMatch.buttons["Mark as done"].firstMatch
        XCTAssertTrue(urgent.exists(within: Self.timeout))

        let color = try averageColor(of: urgent)
        XCTAssertGreaterThan(color.blue, color.red, "the checkbox is \(color)")
    }

    func testALockScreenLineThatCannotReadPagesSaysSoRatherThanNothingOpen() {
        openGallery("lock")

        let notes = app.staticTexts.matching(NSPredicate(format: "label == 'Open Pikos to finish updating'"))
        XCTAssertTrue(notes.firstMatch.exists(within: Self.timeout))
        XCTAssertEqual(notes.count, 2)
    }

    // qa: IOS-173
    func testAWidgetsFirstDrawHasRows() {
        openGallery("placeholder")

        let widgets = app.otherElements.matching(NSPredicate(format: "identifier ENDSWITH ' widget'"))
        XCTAssertTrue(widgets.firstMatch.exists(within: Self.timeout))
        XCTAssertEqual(widgets.count, 4)

        for widget in widgets.allElementsBoundByIndex {
            XCTAssertTrue(widget.buttons["Mark as done"].firstMatch.exists, "\(widget.identifier) has a row")
        }
    }

    // qa: IOS-252:5
    func testTheListWidgetSaysNowBesideThePageOnNow() {
        openGallery("list")

        let widget = app.otherElements["systemLarge widget"].firstMatch
        XCTAssertTrue(widget.exists(within: Self.timeout))
        XCTAssertEqual(widget.staticTexts.matching(identifier: "Now").count, 1)
    }

    // qa: IOS-217
    func testAtTheLargestTextAListWidgetsRowsStayInsideIt() {
        openGallery("list-long", arguments: Self.largestText)

        // The gallery's tile heights, since rows that overflow a widget stretch its element's frame.
        for (family, height) in [("systemSmall", 158.0), ("systemMedium", 158), ("systemLarge", 354)] {
            let widget = app.otherElements["\(family) widget"].firstMatch
            XCTAssertTrue(widget.exists(within: Self.timeout))
            let boxes = widget.buttons.matching(identifier: "Mark as done").allElementsBoundByIndex
            XCTAssertGreaterThan(boxes.count, 1, "\(family) has rows")

            let contentBottom = widget.frame.minY + height - Self.contentMargin
            for box in boxes {
                XCTAssertLessThanOrEqual(box.frame.maxY, contentBottom + 1, "\(family)'s rows")
            }
        }
    }

    // qa: IOS-218
    func testAtTheLargestTextACalendarWidgetsBlocksAreNotDrawnOverEachOther() {
        openGallery("placeholder", arguments: Self.largestText)

        let small = app.otherElements.matching(identifier: "systemSmall widget").element(boundBy: 1)
        let large = app.otherElements["systemLarge widget"].firstMatch
        XCTAssertTrue(large.exists(within: Self.timeout))

        for widget in [small, large] {
            let titles = widget.staticTexts.allElementsBoundByIndex.filter { $0.isHittable }.map(\.frame)
            XCTAssertGreaterThan(titles.count, 2, "\(widget.identifier) has blocks")
            for (index, title) in titles.enumerated() {
                for other in titles[(index + 1)...] {
                    let overlap = title.intersection(other)
                    XCTAssertTrue(
                        overlap.isNull || overlap.height < 1 || overlap.width < 1,
                        "\(widget.identifier): \(title) is over \(other)")
                }
            }
        }
    }

    /// What the gallery, as the system does, leaves around a home-screen widget's content.
    private static let contentMargin: CGFloat = 16

    private func openGallery(_ board: String, arguments: [String] = []) {
        app.terminate()
        app.launchArguments = ["-PikosWidgetGallery", board] + arguments
        app.launch()
    }
}
