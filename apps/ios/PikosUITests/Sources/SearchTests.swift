import XCTest

/// Finding a page or a folder, and what a result offers.
final class SearchTests: PikosUITestCase {
    // qa: IOS-05:3
    func testSearchFindsAPageByItsTitle() {
        quickAdd("Quarterly review today")
        assertRowExists("Quarterly review")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        let focused = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: field)
        XCTAssertEqual(
            XCTWaiter().wait(for: [focused], timeout: 2), .completed,
            "the field has the keyboard as search opens, without a tap of its own")
        field.typeText("quarterly")

        let result = app.buttons["Quarterly review"]
        XCTAssertTrue(result.exists(within: Self.timeout), "full-text search should find it")

        result.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout), "a result opens its page")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(result.exists(within: Self.timeout), "and Back returns to the results")

        app.navigationBars.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(waitForDisappearance(of: field), "Back closes search")
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.isHittable, "onto the list it was opened from")
    }

    // qa: IOS-05:3
    func testSearchCountsCompletedMatchesAndOffersTheToggleOnlyWhenOneMatches() {
        quickAdd("Quarterly review today")
        assertRowExists("Quarterly review")
        row(titled: "Quarterly review").buttons["Mark as done"].firstMatch.tap()
        XCTAssertTrue(waitForDisappearance(of: app.staticTexts["Quarterly review"]))
        quickAdd("Quarterly budget today")
        assertRowExists("Quarterly budget")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("quarterly")
        let show = app.buttons["Show completed (1)"]
        XCTAssertTrue(show.exists(within: Self.timeout), "the finished match is counted")
        show.tap()
        XCTAssertTrue(
            app.buttons["Hide completed (1)"].exists(within: Self.timeout),
            "and still counted once shown")

        field.typeText(" budget")
        XCTAssertTrue(app.buttons["Quarterly budget"].exists(within: Self.timeout))
        XCTAssertTrue(
            waitForDisappearance(of: app.buttons["Hide completed (1)"]),
            "no toggle once nothing finished matches")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label CONTAINS 'completed ('")).firstMatch.exists)
    }

    // qa: IOS-138
    func testAFolderChipInSearchFindsThatFolderWhenAnotherHasItsFirstWord() {
        addFolder("Work")
        quickAdd("Ship the build")
        assertRowExists("Ship the build")
        addFolder("Work Admin")
        quickAdd("File the expenses")
        assertRowExists("File the expenses")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("admin")
        let chip = app.buttons["Work Admin"].firstMatch
        XCTAssertTrue(chip.exists(within: Self.timeout), "the folder is offered as it's typed")
        chip.tap()

        XCTAssertTrue(
            app.buttons["File the expenses"].exists(within: Self.timeout), "its own page is found")
        XCTAssertFalse(app.buttons["Ship the build"].exists, "and not the page in Work")
    }

    // qa: IOS-139
    func testSearchsNextSevenDaysChipFindsAPageSixDaysOut() {
        quickAdd("Renew the visa in 6 days")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("next")
        let chip = app.buttons["Next 7 days"].firstMatch
        XCTAssertTrue(chip.exists(within: Self.timeout), "the chip names the days it covers")
        chip.tap()

        XCTAssertTrue(app.buttons["Renew the visa"].exists(within: Self.timeout))
    }

    // qa: IOS-140
    func testASwipeInFromTheLeftEdgeLeavesSearch() {
        quickAdd("Quarterly review today")
        assertRowExists("Quarterly review")
        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("quarterly")
        XCTAssertTrue(app.buttons["Quarterly review"].exists(within: Self.timeout))
        let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.4))

        edge.press(
            forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.4)),
            withVelocity: .slow, thenHoldForDuration: 0.5)
        XCTAssertTrue(app.buttons["Quarterly review"].isHittable, "a swipe let go early stays in search")

        edge.press(
            forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.4)))
        XCTAssertTrue(waitForDisappearance(of: field), "a full one leaves it")
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.isHittable, "for the list it was opened from")
    }

    // qa: IOS-84
    func testASearchResultHeldMovesToTodayFromItsMenu() {
        showView("Inbox")
        quickAdd("Renew the passport")
        assertRowExists("Renew the passport")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("passport")
        let result = app.buttons["Renew the passport"]
        XCTAssertTrue(result.exists(within: Self.timeout))

        result.press(forDuration: 1.0)
        let today = app.buttons["Today"].firstMatch
        XCTAssertTrue(today.exists(within: Self.timeout), "a held result offers the list's menu")
        XCTAssertTrue(app.buttons["Move to folder"].exists, "with the same moves a list row's has")
        today.tap()

        XCTAssertTrue(
            app.staticTexts["“Renew the passport” moved to Today"].exists(within: 5),
            "the page moves to today from where it was found")
        XCTAssertTrue(
            app.staticTexts["Today"].exists(within: Self.timeout), "and the result shows its new date")
    }

    // qa: IOS-05:3
    func testSearchSuggestsThePageLastOpenedBeforeAnythingIsTyped() {
        quickAdd("Trip notes today")
        assertRowExists("Trip notes")
        app.staticTexts["Trip notes"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout))
        app.navigationBars.buttons.firstMatch.tap()

        app.buttons["Search"].firstMatch.tap()
        XCTAssertTrue(
            app.buttons["Trip notes"].exists(within: Self.timeout),
            "the page just opened is offered with the field still empty")
    }
}
