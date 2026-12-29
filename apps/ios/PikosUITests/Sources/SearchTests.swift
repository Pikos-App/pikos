import XCTest

/// Finding a page or a folder, and what a result offers.
final class SearchTests: PikosUITestCase {
    // qa: IOS-05:3
    func testSearchFindsAPageByItsTitle() {
        launch(with: ["Quarterly review today"])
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
        XCTAssertTrue(field.isGone(within: Self.timeout), "Back closes search")
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.isHittable, "onto the list it was opened from")
    }

    // qa: IOS-05:3
    func testSearchCountsCompletedMatchesAndOffersTheToggleOnlyWhenOneMatches() {
        launch(with: ["Quarterly review today", "Quarterly budget today"])
        assertRowExists("Quarterly review")
        row(titled: "Quarterly review").buttons["Mark as done"].firstMatch.tap()
        XCTAssertTrue(row(titled: "Quarterly review").isGone(within: Self.timeout))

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
            app.buttons["Hide completed (1)"].isGone(within: Self.timeout),
            "no toggle once nothing finished matches")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label CONTAINS 'completed ('")).firstMatch.exists)
    }

    // qa: IOS-316
    func testASearchThatCantBeReadSaysSoAndTriesAgain() {
        launch(with: ["Quarterly review"])
        showView("Inbox")
        assertRowExists("Quarterly review")
        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        alterWorkspace("ALTER TABLE pages RENAME TO pages_away")

        field.typeText("quarterly")
        dismissTheFailure()
        XCTAssertTrue(app.staticTexts["Couldn’t search your pages"].exists(within: 5), "not an empty screen")

        alterWorkspace("ALTER TABLE pages_away RENAME TO pages")
        app.buttons["Try again"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Quarterly review"].exists(within: 5), "the page is found once it can be read")
    }

    // qa: IOS-317
    func testASearchSaysWhenItNeedsAnotherLetterAndWhenItShowsOnlyTheClosest() {
        launch(with: Array(repeating: "Receipt", count: 24) + ["Receipt from Lisbon"])
        wait(until: { self.pageId(titled: "Receipt from Lisbon") != nil })
        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))

        field.typeText("R")
        XCTAssertTrue(app.staticTexts["Type another letter to search"].exists(within: 5))
        field.typeText("eceipt\n")

        let onlyTheClosest = app.staticTexts["Only the closest matches are shown. Add a word to find others."].firstMatch
        for _ in 0..<8 where !onlyTheClosest.exists { app.swipeUp() }
        XCTAssertTrue(onlyTheClosest.exists, "the end of the results isn't the end of what matches")

        field.tap()
        field.typeText(" Lisbon")
        XCTAssertTrue(onlyTheClosest.isGone(within: 5), "one match is all there is")
        XCTAssertTrue(app.buttons["Receipt from Lisbon"].exists)
    }

    // qa: IOS-138
    func testAFolderChipInSearchFindsThatFolderWhenAnotherHasItsFirstWord() {
        launch(inFolders: ["Work": ["Ship the build"], "Work Admin": ["File the expenses"]])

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

    // qa: IOS-140
    func testASwipeInFromTheLeftEdgeLeavesSearch() {
        launch(with: ["Quarterly review today"], animated: true)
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
        XCTAssertTrue(field.isGone(within: Self.timeout), "a full one leaves it")
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.isHittable, "for the list it was opened from")
    }

    // qa: IOS-84
    func testASearchResultHeldMovesToTodayFromItsMenu() {
        launch(with: ["Renew the passport"])
        showView("Inbox")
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
            app.staticTexts["“Renew the passport” moved to today"].exists(within: 5),
            "the page moves to today from where it was found")
        XCTAssertTrue(
            app.staticTexts["Today"].exists(within: Self.timeout), "and the result shows its new date")
    }

    // qa: IOS-05:3
    func testSearchSuggestsThePageLastOpenedBeforeAnythingIsTyped() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        app.navigationBars.buttons.firstMatch.tap()

        app.buttons["Search"].firstMatch.tap()
        XCTAssertTrue(
            app.buttons["Trip notes"].exists(within: Self.timeout),
            "the page just opened is offered with the field still empty")
    }

    // qa: IOS-253:2
    func testAPageFoundByItsBodyOpensAtTheWordsAndStepsToTheNext() {
        launch(with: ["Trip notes today", "Coupon rules today"])
        openPage("Trip notes")
        tapIntoBody()
        app.typeText("Bring the coupon" + String(repeating: "\n", count: 40) + "Post the coupon")
        wait(until: { self.storedBody(titled: "Trip notes")?.contains("Post the coupon") == true })
        app.navigationBars.buttons.firstMatch.tap()

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("post the coupon")
        let result = app.buttons["Trip notes"].firstMatch
        XCTAssertTrue(result.exists(within: Self.timeout))
        result.tap()

        let found = app.descendants(matching: .any)["Found “post the coupon”"].firstMatch
        XCTAssertTrue(found.exists(within: Self.timeout), "the page opens with the searched words in its find bar")
        XCTAssertEqual(found.value as? String, "1 of 1")
        XCTAssertTrue(app.buttons["Hide keyboard"].isGone(within: 5), "without the keyboard")
        let body = app.webViews.firstMatch
        // Marks split a line's text where they start.
        let last = body.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Post the'")).firstMatch
        XCTAssertTrue(last.exists(within: 5))
        XCTAssertTrue(body.frame.contains(last.frame), "scrolled to them")

        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.tap()
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 15) + "coupon")
        XCTAssertTrue(app.buttons["Coupon rules"].exists(within: Self.timeout))
        result.tap()
        let coupon = app.descendants(matching: .any)["Found “coupon”"].firstMatch
        XCTAssertTrue(coupon.exists(within: Self.timeout))
        XCTAssertEqual(coupon.value as? String, "1 of 2")
        app.buttons["Next match"].firstMatch.tap()
        wait(until: { coupon.value as? String == "2 of 2" })
        XCTAssertTrue(body.frame.contains(last.frame), "Next goes to the one below")

        app.buttons["Close find"].firstMatch.tap()
        XCTAssertTrue(coupon.isGone(within: 5))
    }

    // qa: IOS-253:2
    func testAPageFoundByItsTitleOpensWithoutTheFindBar() {
        launch(with: ["Coupon rules today"])
        assertRowExists("Coupon rules")
        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("coupon")
        let result = app.buttons["Coupon rules"].firstMatch
        XCTAssertTrue(result.exists(within: Self.timeout))
        result.tap()

        XCTAssertTrue(app.webViews.firstMatch.textViews.firstMatch.exists(within: Self.timeout), "the editor has loaded")
        XCTAssertFalse(app.buttons["Close find"].exists(within: 2))
    }
}
