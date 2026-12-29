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

        for (family, height) in [
            ("systemSmall", Self.smallTileHeight), ("systemMedium", Self.smallTileHeight), ("systemLarge", 354),
        ] {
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
        app.launchEnvironment["TZ"] = Self.zoneAtMidday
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

    // qa: IOS-259
    func testBackToBackQuarterHoursEachShowATitleInTheSmallAndMediumCalendarWidgets() {
        for phone in ["smallest", "largest"] {
            openGallery("now-tight", arguments: ["-PikosWidgetGalleryPhone", phone])

            let small = app.otherElements.matching(identifier: "systemSmall widget")
            let medium = app.otherElements["systemMedium widget"].firstMatch
            XCTAssertTrue(medium.exists(within: Self.timeout))

            for (name, widget) in [
                ("small", small.element(boundBy: 0)), ("small, all-day pages", small.element(boundBy: 1)),
                ("medium, all-day pages", medium),
            ] {
                for title in ["Call the dentist", "Send the invoice"] {
                    XCTAssertTrue(widget.staticTexts[title].exists, "\(title) in \(name) on the \(phone) iPhone")
                }
            }
        }
    }

    // qa: IOS-260
    func testPagesAtOnceDropTheirTimesThenFoldIntoACountInTheCalendarWidget() {
        // The one phone whose hours are tall enough for a time under a title.
        openGallery("now-tight", arguments: ["-PikosWidgetGalleryPhone", "largest"])

        let small = app.otherElements.matching(identifier: "systemSmall widget")
        let medium = app.otherElements.matching(identifier: "systemMedium widget").element(boundBy: 1)
        XCTAssertTrue(medium.exists(within: Self.timeout))
        let times = NSPredicate(format: "label CONTAINS '–'")

        let twoAtOnce = small.element(boundBy: 2)
        XCTAssertTrue(twoAtOnce.staticTexts["Budget review"].exists)
        XCTAssertTrue(twoAtOnce.staticTexts["Pick up parcel"].exists)
        XCTAssertEqual(twoAtOnce.staticTexts.matching(times).count, 0)

        let threeAtOnce = small.element(boundBy: 3)
        XCTAssertTrue(threeAtOnce.staticTexts["Budget review"].exists)
        XCTAssertEqual(threeAtOnce.staticTexts.matching(times).count, 1)
        XCTAssertFalse(threeAtOnce.staticTexts["Laundry"].exists)
        XCTAssertTrue(threeAtOnce.buttons["2 more: Pick up parcel, Laundry"].exists)

        for title in ["Budget review", "Pick up parcel", "Laundry"] {
            XCTAssertTrue(medium.staticTexts[title].exists, title)
        }
        XCTAssertEqual(medium.staticTexts.matching(times).count, 0)
    }

    // qa: IOS-320
    func testInTheClearLookACalendarBlockIsNotASolidSlabOverItsTitle() throws {
        openGallery("now-started", arguments: Self.clearLook)

        for family in ["systemSmall", "systemMedium", "systemLarge"] {
            let title = app.otherElements["\(family) widget"].firstMatch.staticTexts["Call mom"].firstMatch
            XCTAssertTrue(title.exists(within: Self.timeout), family)

            let color = try averageColor(of: title)
            XCTAssertLessThan(color.red, 220, "\(family)'s title and what's behind it are \(color)")
        }
    }

    // qa: IOS-321
    func testInTheClearLookAnUrgentPageHasAMarkInPlaceOfItsColor() {
        openGallery("list", arguments: Self.clearLook)

        let widget = app.otherElements["systemSmall widget"].firstMatch
        let urgent = widget.staticTexts["File Q1 estimated tax payment"].firstMatch
        XCTAssertTrue(urgent.exists(within: Self.timeout))
        let plain = widget.staticTexts["Order FlexiSpot E7 frame"].firstMatch

        XCTAssertGreaterThan(urgent.frame.minX, plain.frame.minX + 4, "the mark sits before the title")
    }

    // qa: IOS-322
    func testAPageThatBeganBeforeTheCalendarWidgetsHoursShowsItsTitleInThem() {
        openGallery("now-started")

        for family in ["systemSmall", "systemMedium", "systemLarge"] {
            let widget = app.otherElements["\(family) widget"].firstMatch
            let title = widget.staticTexts["Budget review"].firstMatch
            XCTAssertTrue(title.exists(within: Self.timeout), family)
            let header = widget.staticTexts["Today"].firstMatch

            XCTAssertGreaterThan(title.frame.minY, header.frame.maxY, "\(family) draws the title under its header")
        }
    }

    // qa: IOS-323
    func testAPageAtTheEndOfTheCalendarWidgetsHoursIsNotCutThroughItsTitle() {
        openGallery("now-started")

        for family in ["systemSmall", "systemMedium"] {
            let widget = app.otherElements["\(family) widget"].firstMatch
            let title = widget.staticTexts["Laundry"].firstMatch
            XCTAssertTrue(title.exists(within: Self.timeout), family)

            let contentBottom = widget.frame.minY + Self.smallTileHeight - Self.contentMargin
            XCTAssertLessThanOrEqual(title.frame.maxY, contentBottom + 1, family)
        }
    }

    // qa: IOS-324
    func testALockScreenLineSaysWhenBeforeATitleTooLongToFit() {
        openGallery("lock-edge")

        let lines = app.otherElements.matching(identifier: "accessoryInline tile")
        let upcoming = lines.element(boundBy: 0).staticTexts.firstMatch
        XCTAssertTrue(upcoming.exists(within: Self.timeout))
        XCTAssertEqual(upcoming.label, "Tomorrow · Gym: legs day")
        let current = lines.element(boundBy: 1).staticTexts.firstMatch

        XCTAssertTrue(current.label.hasPrefix("Until "), current.label)
    }

    // qa: IOS-325
    func testALockScreenListNamesTheDayOfAPageThatIsNotToday() {
        openGallery("lock-edge")

        let list = app.otherElements.matching(identifier: "accessoryRectangular tile").element(boundBy: 0)
        XCTAssertTrue(list.exists(within: Self.timeout))

        XCTAssertEqual(list.staticTexts.matching(identifier: "Tomorrow").count, 2)
    }

    // qa: IOS-326
    func testTheFocusActivityGivesALongTitleTwoLinesBesideItsClock() {
        for arguments in [[], Self.largestText] {
            openGallery("lock-edge", arguments: arguments)

            let activity = app.otherElements["focus activity"].firstMatch
            let title = activity.staticTexts["Quarterly planning with the whole design and engineering group"].firstMatch
            XCTAssertTrue(title.exists(within: Self.timeout), "at \(arguments)")
            let heading = activity.staticTexts["Focusing"].firstMatch

            XCTAssertGreaterThan(title.frame.height, heading.frame.height * 2, "at \(arguments)")
        }
    }

    private static let clearLook = ["-PikosWidgetGalleryTinted", "YES"]

    /// The gallery's small and medium widgets. An element's own frame won't do, since what overflows a widget
    /// stretches it.
    private static let smallTileHeight: CGFloat = 158

    /// What the gallery, as the system does, leaves around a home-screen widget's content.
    private static let contentMargin: CGFloat = 16

    /// The sample pages sit around now, and late in the evening start above the hours a widget shows.
    private static var zoneAtMidday: String {
        let hoursFromMidday = 12 - Int(Date.now.timeIntervalSince1970 / 3600) % 24

        // This family of names counts hours west of Greenwich.
        return hoursFromMidday >= 0 ? "Etc/GMT-\(hoursFromMidday)" : "Etc/GMT+\(-hoursFromMidday)"
    }

    private func openGallery(_ board: String, arguments: [String] = []) {
        app.terminate()
        app.launchArguments = ["-PikosWidgetGallery", board] + arguments
        app.launch()
    }
}
