import XCTest

/// An open page: its header, its editor and its menu, and what happens when it changes elsewhere.
final class OpenPageTests: PikosUITestCase {
    // qa: IOS-119
    func testAReminderChangedElsewhereShowsOnTheOpenPage() {
        openPageAlteredElsewhere(
            "Call the dentist", from: "Call the dentist today at 11pm",
            """
            INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
            SELECT 'from-the-mac', id, 120, created_at FROM pages WHERE title = 'Call the dentist'
            """)

        XCTAssertTrue(
            app.buttons["Reminders: 2 hr"].exists(within: Self.timeout),
            "the chip on the open page names the lead set on the other device")
    }

    // qa: IOS-120
    func testAPageTrashedElsewhereSaysSoAndCanBeRestoredOrClosed() {
        let trash = """
            UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Trip notes'
            """
        openPageAlteredElsewhere("Trip notes", from: "Trip notes today", trash)
        let message = app.staticTexts["This page is in the Trash."]
        XCTAssertTrue(message.exists(within: Self.timeout), "the open page says it was trashed")
        XCTAssertFalse(textInput("Title").isEnabled, "and its title takes no typing")

        tapRestoreInTheBar()
        XCTAssertTrue(message.isGone(within: Self.timeout), "restoring takes the bar away")
        XCTAssertTrue(textInput("Title").isEnabled, "and the page can be written in again")
        XCTAssertNil(pageColumn("deleted_at", titled: "Trip notes"), "the page is out of the trash")

        alterWhileAway(trash)
        XCTAssertTrue(message.exists(within: Self.timeout))
        app.buttons["Close"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").isGone(within: Self.timeout), "closing leaves the page")
        XCTAssertFalse(app.staticTexts["Trip notes"].exists, "which the list no longer shows")
    }

    // qa: IOS-301
    func testAPageThatCannotBeReadSaysSoAndOpensOnTryAgain() {
        launch(with: ["Trip notes today"])
        assertRowExists("Trip notes")
        alterWorkspace("ALTER TABLE page_chunks RENAME TO page_chunks_away")
        app.collectionViews.staticTexts["Trip notes"].firstMatch.tap()
        dismissTheFailure()
        XCTAssertTrue(app.staticTexts["Couldn’t load this page"].exists(within: Self.timeout))
        XCTAssertFalse(app.staticTexts["This page may have been deleted."].exists, "it's still there")

        alterWorkspace("ALTER TABLE page_chunks_away RENAME TO page_chunks")
        app.buttons["Try again"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout), "the page opens once it can be read")
    }

    // qa: IOS-332
    func testAPagesTitleAndDetailsAreThereBeforeItIsRead() {
        launch(with: ["Trip notes today at 11pm #travel", "Water the plants every day"])
        app.terminate()
        app.launchEnvironment["PIKOS_PAGE_READ_DELAY_MS"] = "8000"
        app.launch()

        assertRowExists("Trip notes")
        app.collectionViews.staticTexts["Trip notes"].firstMatch.tap()
        assertHeaderBeforeWords("Trip notes", ["When: Today", "Time: 11:00pm", "Tags: #travel"])
        app.navigationBars.buttons["Back"].firstMatch.tap()

        app.buttons["Calendar"].firstMatch.tap()
        showCalendarDay(1)
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Water the plants'")).firstMatch.tap()
        assertHeaderBeforeWords("Water the plants", ["When: Today"])
    }

    private func assertHeaderBeforeWords(
        _ title: String, _ details: [String], file: StaticString = #filePath, line: UInt = #line
    ) {
        let field = textInput("Title")
        XCTAssertTrue(field.exists(within: 4), "the title is there before the page is read", file: file, line: line)
        XCTAssertEqual(field.value as? String, title, file: file, line: line)
        for detail in details {
            XCTAssertTrue(app.buttons[detail].exists, "\(detail) is there too", file: file, line: line)
        }
        XCTAssertEqual(app.webViews.count, 0, "its words aren't read yet", file: file, line: line)
        XCTAssertTrue(app.webViews.firstMatch.exists(within: Self.timeout), "and then they are", file: file, line: line)
        XCTAssertEqual(field.value as? String, title, "with the title as it was", file: file, line: line)
    }

    // qa: IOS-333
    func testOnePageOpenedAfterAnotherNeverHoldsTheFirstOnesWords() {
        launch(with: ["Trip notes today", "Shopping today"])
        openPage("Trip notes")
        tapIntoBody()
        app.typeText("Pack the charger")
        wait(until: { self.storedBody(titled: "Trip notes")?.contains("Pack the charger") ?? false })
        app.navigationBars.buttons["Back"].firstMatch.tap()

        openPage("Shopping")
        let document = app.webViews.firstMatch
        XCTAssertTrue(document.exists(within: Self.timeout))
        tapIntoBody()
        XCTAssertFalse(document.staticTexts["Pack the charger"].exists, "the page opens with its own words")
        app.typeText("Milk")
        XCTAssertTrue(document.staticTexts["Milk"].exists(within: 5))
        for _ in 0..<3 { app.typeKey("z", modifierFlags: .command) }
        XCTAssertFalse(document.staticTexts["Pack the charger"].exists, "and undo goes back no further than it")
        app.typeText("Bread")
        wait(until: { self.storedBody(titled: "Shopping")?.contains("Bread") ?? false })
        XCTAssertFalse(storedBody(titled: "Shopping")?.contains("charger") ?? true)
        app.navigationBars.buttons["Back"].firstMatch.tap()

        openPage("Trip notes")
        XCTAssertTrue(document.staticTexts["Pack the charger"].exists(within: Self.timeout), "nor does the first change")
        XCTAssertEqual(storedBody(titled: "Trip notes")?.contains("Bread"), false)
    }

    // qa: IOS-302
    func testAPageDeletedForGoodWhileInTheTrashStopsOfferingRestore() {
        openPageAlteredElsewhere(
            "Trip notes", from: "Trip notes today",
            "UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Trip notes'")
        XCTAssertTrue(app.buttons["Restore"].firstMatch.exists(within: Self.timeout))
        XCTAssertFalse(app.buttons["Start timing this page"].firstMatch.isEnabled, "nor can it be timed")

        alterWhileAway("DELETE FROM pages WHERE title = 'Trip notes'")

        XCTAssertTrue(app.staticTexts["Page unavailable"].exists(within: Self.timeout))
        XCTAssertFalse(app.buttons["Restore"].exists)
    }

    // qa: IOS-304
    /// Read off the picture: the words were in the document and WebKit hadn't drawn them.
    func testAPageWithNothingInItShowsStartWriting() throws {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        let document = app.webViews.firstMatch
        XCTAssertTrue(document.exists(within: Self.timeout))
        let screen = app.frame
        let firstLine = CGVector(dx: 60 / screen.width, dy: (document.settledFrame().minY + 18) / screen.height)
        let blank = CGVector(dx: 0.5, dy: 0.7)

        wait(until: {
            guard let words = try? self.colorOnScreen(at: firstLine, reaching: 33),
                let ground = try? self.colorOnScreen(at: blank, reaching: 33)
            else { return false }
            return abs(words.red - ground.red) > 5
        })
    }

    // qa: IOS-303
    func testAPhotoThatIsNotOnThisDeviceSaysSo() {
        launch(with: ["Harbour walk today"])
        assertRowExists("Harbour walk")
        app.terminate()
        showMissingPhoto(inPage: "Harbour walk")
        app.launch()
        openPage("Harbour walk")

        XCTAssertTrue(bodyText("This photo isn’t on this device.").exists(within: Self.timeout))
    }

    // qa: IOS-204
    func testRestoringACalendarsPageFromItsOwnBarAsksFirst() {
        openPageAlteredElsewhere(
            "Standup", from: "Standup today",
            Self.standupComesFromACalendar
                + "; UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Standup'")
        let message = app.staticTexts["This page is in the Trash."]
        XCTAssertTrue(message.exists(within: Self.timeout), "the open page says it was trashed")

        tapRestoreInTheBar()
        XCTAssertTrue(app.staticTexts["Restore “Standup”?"].exists(within: 5), "a calendar's page asks first")
        XCTAssertNotNil(pageColumn("deleted_at", titled: "Standup"), "and stays in the trash meanwhile")
        app.sheets.buttons["Restore"].firstMatch.tap()

        XCTAssertTrue(message.isGone(within: Self.timeout), "restoring takes the bar away")
        XCTAssertNil(pageColumn("deleted_at", titled: "Standup"), "the page is out of the trash")
    }

    // qa: IOS-181
    func testACalendarsPageShowsItsDateTimeAndRepeatWithoutOpeningThem() {
        openPageAlteredElsewhere(
            "Standup", from: "Standup today every day at 11pm", Self.standupComesFromACalendar)

        let repeats = app.descendants(matching: .any)["Repeat: Every day"].firstMatch
        XCTAssertTrue(repeats.exists(within: Self.timeout), "the rule is said")
        XCTAssertTrue(app.buttons["Repeat: Every day"].isGone(within: Self.timeout), "and isn't a button")
        let date = app.descendants(matching: .any)["When: Today, 11:00pm"].firstMatch
        XCTAssertTrue(date.exists, "the date and time are read together")
        repeats.tap()
        date.tap()
        XCTAssertFalse(app.buttons["Tomorrow"].exists(within: 2), "neither opens anything to change")
        XCTAssertFalse(app.buttons["Every weekday"].exists)
    }

    // qa: IOS-92
    func testThePageMenuOffersARemindersAndThePagesInfo() {
        launch(with: ["Renew the passport today at 11pm"])
        openPage("Renew the passport")

        app.buttons["Page options"].firstMatch.tap()
        let any = app.descendants(matching: .any)
        XCTAssertTrue(
            any.matching(NSPredicate(format: "label BEGINSWITH 'Created '")).firstMatch
                .exists(within: 5),
            "the menu says when the page was made")
        XCTAssertTrue(any.matching(NSPredicate(format: "label BEGINSWITH 'Updated '")).firstMatch.exists)
        XCTAssertTrue(any.matching(NSPredicate(format: "label == '0 words'")).firstMatch.exists)
        XCTAssertTrue(any.matching(NSPredicate(format: "label == '< 1 min read'")).firstMatch.exists)

        app.buttons["Reminder"].firstMatch.tap()
        app.buttons["30 minutes before"].firstMatch.tap()
        XCTAssertTrue(
            app.buttons["Reminders: 30 min"].exists(within: Self.timeout),
            "a lead picked from the page menu reaches the header's chip")
    }

    // qa: IOS-343
    func testAnAllDayPagesReminderTurnsOffWhereItWasTurnedOn() {
        launch(with: ["Renew the passport tomorrow"])
        showView("Inbox")
        openPage("Renew the passport")
        let chip = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Remind'")).firstMatch
        let dayBefore = app.buttons["Day before at 9:00"].firstMatch

        chip.tap()
        XCTAssertTrue(dayBefore.exists(within: 5))
        dayBefore.tap()
        XCTAssertTrue(app.buttons["Reminders: Day before"].exists(within: Self.timeout))

        chip.tap()
        XCTAssertTrue(dayBefore.exists(within: 5))
        XCTAssertFalse(app.buttons["Clear"].firstMatch.exists, "None and the reminder itself already do that")
        dayBefore.tap()
        XCTAssertTrue(app.buttons["Reminders: Day before"].isGone(within: Self.timeout))
    }

    // qa: IOS-106
    func testAPageIsSharedFromItsMenuAsAFileNamedAfterIt() {
        launch(with: ["Packing list today"])
        openPage("Packing list")

        app.buttons["Page options"].firstMatch.tap()
        let share = app.buttons["Share…"].firstMatch
        XCTAssertTrue(share.exists(within: 5), "the page menu offers Share")
        share.tap()

        XCTAssertTrue(
            app.otherElements["ActivityListView"].firstMatch.exists(within: Self.timeout),
            "the system share sheet opens")
        let named = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS 'Packing list'"))
        XCTAssertTrue(named.firstMatch.exists(within: 5), "holding the page under its title")
    }

    // qa: IOS-249:2
    func testSharingAPageWithoutAPhotoItShowsSaysSoOnceTheShareSheetCloses() {
        launch(with: ["Harbour walk today"])
        assertRowExists("Harbour walk")
        app.terminate()
        showMissingPhoto(inPage: "Harbour walk")
        app.launch()
        openPage("Harbour walk")

        app.buttons["Page options"].firstMatch.tap()
        let share = app.buttons["Share…"].firstMatch
        XCTAssertTrue(share.exists(within: 5), "the page menu offers Share")
        share.tap()
        closeShareSheet()

        let alert = app.alerts["Some of this page was left out"].firstMatch
        XCTAssertTrue(alert.exists(within: Self.timeout), "the person is told once the sheet is gone")
        XCTAssertTrue(
            alert.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "1 image isn’t in the export"))
                .firstMatch.exists)
    }

    // qa: IOS-11
    /// The one flow that crosses into the webview, so it proves the editor bundle shipped.
    func testOpeningAPageShowsTheEditor() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")

        XCTAssertEqual(textInput("Title").value as? String, "Trip notes")
        XCTAssertTrue(
            app.webViews.firstMatch.exists(within: Self.timeout),
            "and the editor webview loads — a missing bundle fails here")
    }

    // qa: IOS-284
    func testAPageFoldsBackTowardsTheRowResultOrBlockItWasOpenedFrom() throws {
        launch(with: ["Trip notes today", "Coffee with Sam today at 11am for 2 hours"], animated: true)
        openPage("Trip notes")
        try assertThePageFoldsUnderTheFinger("from a row")

        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("trip")
        let result = app.buttons["Trip notes"].firstMatch
        XCTAssertTrue(result.exists(within: Self.timeout))
        result.tap()
        try assertThePageFoldsUnderTheFinger("from a search result")
        XCTAssertTrue(result.waitForHittable(), "back on the results")
        app.navigationBars.buttons.firstMatch.tap()

        app.buttons["Calendar"].firstMatch.tap()
        let block = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Coffee with Sam'")).firstMatch
        XCTAssertTrue(block.exists(within: Self.timeout))
        for _ in 0..<3 where !block.isHittable { app.scrollViews.firstMatch.swipeDown() }
        block.tap()
        try assertThePageFoldsUnderTheFinger("from a calendar block")
        XCTAssertTrue(block.waitForHittable(), "back on the calendar")
    }

    // qa: IOS-285
    func testADragDownOrAcrossTheTextNeverClosesThePage() {
        launch(with: ["Trip notes today"], animated: true)
        openPage("Trip notes")
        tapIntoBody()
        app.typeText("Pack the charger")

        dragDown(from: 0.3, to: 0.45)
        XCTAssertTrue(bodyText("Pack the charger").isHittable, "a short drag while typing")

        dragDown(from: 0.3, to: 0.95)
        XCTAssertTrue(bodyText("Pack the charger").isHittable, "one that reaches the keyboard")

        tapIntoBody()
        app.buttons["Bold"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(
            forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.97)),
            withVelocity: .fast, thenHoldForDuration: 0)
        XCTAssertTrue(bodyText("Pack the charger").isHittable, "one from the formatting bar")

        if app.keyboards.firstMatch.exists { app.buttons["Hide keyboard"].firstMatch.tap() }
        dragDown(from: 0.4, to: 0.9)
        XCTAssertTrue(bodyText("Pack the charger").isHittable, "one with the keyboard away, at the page's top")
        dragDown(from: 0.2, to: 0.9)
        XCTAssertTrue(bodyText("Pack the charger").isHittable, "one from the title")

        let text = app.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.6))
        text.press(
            forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.6)),
            withVelocity: .fast, thenHoldForDuration: 0)
        XCTAssertTrue(bodyText("Pack the charger").isHittable, "a drag across the text")
    }

    private func dragDown(from top: CGFloat, to bottom: CGFloat) {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: top)).press(
            forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: bottom)),
            withVelocity: .fast, thenHoldForDuration: 0)
    }

    /// A push slides the page away at its full height, so only a page that shrinks shows the dimmed screen
    /// behind it under its bottom edge.
    private func assertThePageFoldsUnderTheFinger(
        _ opened: String, file: StaticString = #filePath, line: UInt = #line
    ) throws {
        let page = app.webViews.firstMatch
        XCTAssertTrue(page.exists(within: Self.timeout), file: file, line: line)
        page.settledFrame()
        let underThePage = CGVector(dx: 0.95, dy: 0.97)
        let open = try colorOnScreen(at: underThePage)
        var held: (red: Int, green: Int, blue: Int)?

        let screen = app.frame
        TouchPath(stops: [
            .init(point: CGPoint(x: 1, y: screen.midY), hold: 0.05),
            .init(point: CGPoint(x: screen.width * 0.6, y: screen.midY), hold: 2),
            .init(point: CGPoint(x: screen.width * 0.95, y: screen.midY), hold: 0),
        ]).perform(whileDown: {
            Thread.sleep(forTimeInterval: 1.2)
            held = try? self.colorOnScreen(at: underThePage)
        })

        XCTAssertLessThan(
            try XCTUnwrap(held).red, open.red - 20, "a page opened \(opened) shrinks as it's pulled back",
            file: file, line: line)
        XCTAssertTrue(page.isGone(within: Self.timeout), "and closes when let go", file: file, line: line)
    }

    // qa: IOS-245
    func testTappingALinkToAPageOpensItAndBackReturns() {
        showView("Start here")
        openPage("Link this page to another")
        let link = app.webViews.staticTexts["Welcome to Pikos"].firstMatch
        XCTAssertTrue(link.exists(within: Self.timeout), "the starter page links to the first one")

        link.tap()
        wait(until: { self.textInput("Title").value as? String == "Welcome to Pikos" })

        app.navigationBars.buttons.firstMatch.tap()
        wait(until: { self.textInput("Title").value as? String == "Link this page to another" })
    }

    // qa: IOS-18
    /// Leaving the app mid-title keeps the title, though focus never left the field.
    func testATitleTypedJustBeforeLeavingTheAppIsKept() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        let title = textInput("Title")
        title.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        title.typeText(" for Lisbon")
        XCTAssertEqual(title.value as? String, "Trip notes for Lisbon")

        XCUIDevice.shared.press(.home)
        app.terminate()
        app.launch()

        // Relaunching may land back on the page, where the title is a field's value, or on the list.
        let kept = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@ OR value == %@", "Trip notes for Lisbon", "Trip notes for Lisbon"))
            .firstMatch
        XCTAssertTrue(kept.exists(within: Self.timeout), "the edit was saved on the way out")
    }

    func testAnEditorEndedMidSentenceComesBackWithItsWordsAndCaret() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        tapIntoBody()
        app.typeText("Pack the charger and")
        wait(until: { self.storedBody(of: "Trip notes", contains: "Pack the charger and") })

        endEditorProcess()
        waitForTheEditorToReturn()

        XCTAssertTrue(bodyText("Pack the charger and").exists(within: Self.timeout), "the words are back")
        XCTAssertTrue(app.buttons["Bold"].firstMatch.exists(within: Self.timeout), "and the caret with them")
        app.typeText(" the tent")
        wait(until: { self.storedBody(of: "Trip notes", contains: "Pack the charger and the tent") })
    }

    func testWordsTypedJustBeforeLeavingAreThereWhenTheEditorEndsInTheBackground() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        tapIntoBody()
        app.typeText("Pack the charger and")
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: Self.timeout), "the app is put away")
        wait(until: { self.storedBody(of: "Trip notes", contains: "Pack the charger and") })

        endEditorProcess()
        app.activate()
        waitForTheEditorToReturn()

        XCTAssertTrue(bodyText("Pack the charger and").exists(within: Self.timeout), "the words are back")
        tapIntoBody()
        app.typeText(" the tent")
        wait(until: { self.storedBody(of: "Trip notes", contains: " the tent") })
        XCTAssertTrue(storedBody(of: "Trip notes", contains: "Pack the charger and"))
    }

    // qa: IOS-237
    func testAPhotoOpensFullSizeAndASwipeDownPutsItBackInThePage() throws {
        launch(with: ["Trip notes today"], animated: true)
        assertRowExists("Trip notes")
        try leavePhoto(named: "harbour.png", inPage: "Trip notes")
        openPage("Trip notes")
        let photo = app.webViews.buttons["Open photo, Harbour"].firstMatch
        XCTAssertTrue(photo.exists(within: Self.timeout))
        let place = photo.settledFrame()

        photo.tap()

        let viewer = app.otherElements["QLPreviewControllerView"].firstMatch
        XCTAssertTrue(viewer.exists(within: Self.timeout), "iOS's viewer is open")
        XCTAssertFalse(app.keyboards.firstMatch.exists, "opening a photo doesn't start typing")
        // iOS opens it with its controls showing, and a drag while it's still growing is lost.
        let share = app.buttons["Share"].firstMatch
        XCTAssertTrue(share.exists(within: Self.timeout), "share and save are there")
        _ = share.settledFrame()
        _ = app.images["Liftable subject available"].firstMatch.exists(within: 3)

        viewer.swipeDown()

        XCTAssertTrue(viewer.isGone(within: Self.timeout), "a swipe down closes it")
        XCTAssertEqual(photo.settledFrame(), place, "back in its place in the page")
        photo.tap()
        XCTAssertTrue(viewer.exists(within: Self.timeout), "and it opens again")
    }

    // qa: IOS-223:2
    func testAPageWithoutASubtitleOffersNoneAndReturnInItsTitleGoesToItsWords() {
        launch(with: ["Errand today"])
        openPage("Errand")
        let title = textInput("Title")
        XCTAssertTrue(title.exists(within: Self.timeout))
        XCTAssertFalse(textInput("Subtitle").exists, "nothing offers a subtitle")
        title.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        title.typeText("s")

        app.typeKey(.leftArrow, modifierFlags: [])
        app.typeText("\n")

        XCTAssertTrue(app.buttons["Hide keyboard"].exists(within: 5), "the page's words have the keyboard")
        app.typeText("Before noon")
        XCTAssertTrue(bodyText("Before noon").exists(within: Self.timeout))
        wait(until: { self.pageId(titled: "Errands") != nil })
    }

    // qa: IOS-223:2
    func testReturnInTheTitleGoesToASubtitleThePageHasAndInTheSubtitleEndsTyping() {
        launch(with: ["Errand today"])
        giveSubtitle("Before", toPage: "Errand")
        openPage("Errand")
        let title = textInput("Title")
        XCTAssertTrue(title.exists(within: Self.timeout))
        title.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        title.typeText("s")

        app.typeKey(.leftArrow, modifierFlags: [])
        app.typeText("\n")

        let subtitle = textInput("Subtitle")
        assertHasKeyboardFocus(subtitle)
        XCTAssertEqual(title.value as? String, "Errands", "Return inside a word leaves it whole")
        app.typeText(" noon\n")
        XCTAssertTrue(app.keyboards.firstMatch.isGone(within: Self.timeout), "Return in the subtitle ends typing")
        XCTAssertEqual(subtitle.value as? String, "Before noon")
        wait(until: { self.pageColumn("subtitle", titled: "Errands") == "Before noon" })
    }

    // qa: IOS-334
    func testAClearedSubtitleCanBeRetypedUntilItIsLeftAndThenIsGoneForGood() {
        launch(with: ["Trip notes today"])
        giveSubtitle("By train", toPage: "Trip notes")
        openPage("Trip notes")
        let subtitle = textInput("Subtitle")
        XCTAssertTrue(subtitle.exists(within: Self.timeout))
        let clear = { (count: Int) in
            self.app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: count))
        }

        subtitle.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        clear("By train".count)
        wait(until: { self.pageColumn("ifnull(subtitle, 'none')", titled: "Trip notes") == "none" })
        assertHasKeyboardFocus(subtitle)
        app.typeText("By sea")
        wait(until: { self.pageColumn("subtitle", titled: "Trip notes") == "By sea" })

        clear("By sea".count)
        app.typeText("\n")
        XCTAssertTrue(subtitle.isGone(within: 5), "an empty one goes when it's left")

        app.navigationBars.buttons["Back"].tap()
        openPage("Trip notes")
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout))
        XCTAssertFalse(subtitle.exists, "and the page doesn't offer one again")
        XCTAssertEqual(pageColumn("ifnull(subtitle, 'none')", titled: "Trip notes"), "none")
    }

    func testARenameFromElsewhereStaysWhenAFocusedFieldIsLeftUntouched() {
        launch(with: ["Trip notes today"])
        giveSubtitle("By train", toPage: "Trip notes")
        openPage("Trip notes")
        let title = textInput("Title")
        let subtitle = textInput("Subtitle")
        title.tap()
        assertHasKeyboardFocus(title)

        alterWhileAway("UPDATE pages SET title = 'Lisbon notes' WHERE title = 'Trip notes'")
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: Self.timeout))
        assertHasKeyboardFocus(title)
        wait(until: { title.value as? String == "Lisbon notes" })
        app.typeText("\n")
        assertHasKeyboardFocus(subtitle)

        alterWhileAway("UPDATE pages SET subtitle = 'Five days in May' WHERE title = 'Lisbon notes'")
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: Self.timeout))
        assertHasKeyboardFocus(subtitle)
        wait(until: { subtitle.value as? String == "Five days in May" })
        app.typeText("\n")
        XCTAssertTrue(app.keyboards.firstMatch.isGone(within: Self.timeout))

        app.navigationBars.buttons["Back"].tap()
        assertRowExists("Lisbon notes", "leaving the title didn't put the old name back")
        XCTAssertEqual(pageColumn("subtitle", titled: "Lisbon notes"), "Five days in May")
    }

    func testATitleAndSubtitleThatFailedToSaveAreSavedWhenTheFieldIsLeft() {
        launch(with: ["Trip notes today"])
        giveSubtitle("Five days", toPage: "Trip notes")
        openPage("Trip notes")
        let title = textInput("Title")
        let subtitle = textInput("Subtitle")

        title.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        failTheSaveOf("title") { title.typeText(" for Lisbon") }
        title.tap()
        app.typeText("\n")
        wait(until: { self.pageId(titled: "Trip notes for Lisbon") != nil })

        assertHasKeyboardFocus(subtitle)
        failTheSaveOf("subtitle") { subtitle.typeText(" in May") }
        subtitle.tap()
        app.typeText("\n")
        wait(until: { self.pageColumn("subtitle", titled: "Trip notes for Lisbon") == "Five days in May" })
    }

    // qa: IOS-65
    func testTheHeaderHidesInTheContentAndTheBarTitleBringsItBack() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        let title = textInput("Title")
        let document = app.webViews.firstMatch

        tapIntoBody()
        app.typeText(String(repeating: "Day\n", count: 40))
        XCTAssertTrue(title.isGone(within: Self.timeout), "the content taking the keyboard gives the header's height back")
        app.buttons["Hide keyboard"].tap()
        XCTAssertTrue(title.exists(within: 5), "and letting it go brings the header back")

        // Reading down the page and back up first must not keep the header on screen.
        document.swipeUp()
        document.swipeDown()
        document.tap()
        XCTAssertTrue(title.isGone(within: Self.timeout), "writing again after a scroll hides it again")

        app.navigationBars.buttons["Trip notes"].tap()
        XCTAssertTrue(title.exists(within: 5), "tapping the bar's title brings it back")
        XCTAssertTrue(
            (title.value(forKey: "hasKeyboardFocus") as? Bool) ?? false, "with the title taking the typing")

        document.tap()
        XCTAssertTrue(title.isGone(within: Self.timeout), "going back to the content hides it again")
    }

    func testALongTitleInTheBarStaysOnScreenWhileTheContentIsEdited() {
        let longTitle = "Plan the kitchen renovation budget with quotes from three builders and the bank"
        launch(with: ["\(longTitle) today"])
        openPage(longTitle)
        let title = textInput("Title")

        tapIntoBody()
        XCTAssertTrue(title.isGone(within: Self.timeout))

        let bar = app.navigationBars.firstMatch
        let barTitle = bar.buttons[longTitle]
        XCTAssertTrue(barTitle.exists(within: 5))
        let back = bar.buttons["Back"]
        let timer = bar.buttons["Start timing this page"]
        XCTAssertTrue(barTitle.frame.minX >= back.frame.maxX, "the bar's title is cut short, clear of Back")
        XCTAssertTrue(barTitle.frame.maxX <= timer.frame.minX, "and clear of the buttons on the right")

        timer.tap()
        let stop = bar.buttons["Stop timing"]
        XCTAssertTrue(stop.exists(within: 5))
        let elapsed = bar.staticTexts.allElementsBoundByIndex.filter { $0.label != longTitle }
        let rightEdge = elapsed.map(\.frame.minX).reduce(stop.frame.minX, min)
        XCTAssertTrue(barTitle.frame.maxX <= rightEdge, "a running focus timer stays clear of it too")

        // A running session outlives the app and would reopen this page on the next test's launch.
        stop.tap()
        XCTAssertTrue(timer.exists(within: 5))
    }

    // qa: IOS-69
    func testAFocusSessionHidesTheHeaderUntilItStops() {
        launch(with: ["Essay draft today"])
        openPage("Essay draft")
        let title = textInput("Title")

        app.buttons["Start timing this page"].tap()
        XCTAssertTrue(title.isGone(within: Self.timeout), "starting focus gives the header's height back")

        app.buttons["Stop timing"].tap()
        let notice = app.staticTexts["Under 30 seconds, not recorded"]
        XCTAssertTrue(notice.exists(within: 5), "stopping says what was kept")
        XCTAssertFalse(app.alerts.firstMatch.exists, "with nothing to dismiss")
        XCTAssertTrue(title.exists(within: 5), "stopping brings it back")

        app.buttons["Start timing this page"].tap()
        XCTAssertTrue(title.isGone(within: Self.timeout))
        app.navigationBars.buttons["Essay draft"].tap()
        XCTAssertTrue(title.exists(within: 5), "tapping the bar's title brings it back mid-session")

        XCTAssertTrue(notice.isGone(within: 10), "the first session's notice clears itself")
        app.navigationBars.buttons["Back"].tap()
        XCTAssertTrue(notice.exists(within: 5), "leaving the page ends the session and says so on the list")
    }

    // qa: IOS-206
    func testAFocusSessionThatCouldNotBeRecordedSaysSo() {
        launch(with: ["Essay draft today"])
        alterWorkspace(
            "CREATE TRIGGER refuse BEFORE INSERT ON focus_sessions BEGIN SELECT RAISE(ABORT, 'refused'); END")
        openPage("Essay draft")

        app.buttons["Start timing this page"].tap()
        let stop = app.buttons["Stop timing"]
        XCTAssertTrue(stop.exists(within: 5))
        let shortestRecorded: TimeInterval = 30
        Thread.sleep(forTimeInterval: shortestRecorded + 1)
        stop.tap()

        XCTAssertTrue(
            app.staticTexts["Focus session finished, but it wasn’t recorded."].exists(within: 5),
            "a session that couldn't be saved is never passed over in silence")
        XCTAssertFalse(app.alerts.firstMatch.exists)
    }

    // qa: IOS-26
    func testThePageMenuCompletesAnOpenPageAndReopensAFinishedOne() {
        launch(with: ["Water the fern"])
        showView("Inbox")
        let title = app.collectionViews.staticTexts["Water the fern"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))

        holdForMenu(title)
        let complete = app.buttons["Complete"].firstMatch
        XCTAssertTrue(complete.exists(within: 5), "an open page's menu offers Complete")
        XCTAssertFalse(app.buttons["Reopen"].exists, "and not Reopen")
        tapInMenu(complete)
        XCTAssertTrue(title.isGone(within: 5), "completing takes it off the list")

        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Completed'")).firstMatch.tap()
        XCTAssertTrue(title.exists(within: 5), "it's listed under Completed")
        holdForMenu(title)
        XCTAssertTrue(app.buttons["Reopen"].firstMatch.exists(within: 5), "a finished page's menu offers Reopen")
    }

    // qa: IOS-125
    func testAChangeFromAnOpenPagesMenuIsUndoneOnThePage() {
        launch(with: ["Water the plants today"])
        showView("Inbox")
        openPage("Water the plants")
        let before = scheduledStart(titled: "Water the plants")

        app.buttons["Page options"].firstMatch.tap()
        let tomorrow = app.buttons["Tomorrow"].firstMatch
        XCTAssertTrue(tomorrow.exists(within: 5))
        tomorrow.tap()

        let undo = app.buttons["Undo"]
        XCTAssertTrue(undo.firstMatch.exists(within: 5), "the page offers the change back")
        XCTAssertEqual(app.buttons.matching(identifier: "Undo").count, 1, "and only the page does")
        XCTAssertTrue(undo.firstMatch.isHittable, "where it can be tapped")
        XCTAssertNotEqual(scheduledStart(titled: "Water the plants"), before)
        undo.firstMatch.tap()

        let isBack = NSPredicate { _, _ in self.scheduledStart(titled: "Water the plants") == before }
        wait(for: [expectation(for: isBack, evaluatedWith: nil)], timeout: 5)
        XCTAssertTrue(textInput("Title").exists, "without leaving the page")
    }

    // qa: IOS-87
    func testAPageWithNoTagsShowsOnlyTheTagIcon() {
        launch(with: ["Pack the lunch"])
        showView("Inbox")
        openPage("Pack the lunch")

        let tags = app.buttons["Tags: No tags"].firstMatch
        XCTAssertTrue(tags.exists(within: Self.timeout), "the tags button is still there to tap")
        XCTAssertLessThanOrEqual(tags.frame.width, tags.frame.height + 2, "and it is the icon alone, with no words beside it")
    }

    // qa: IOS-261:2
    func testAnOpenPagesDetailsAreInTheMacsOrderAndEachAnswersAFinger() {
        launch(with: ["Call the dentist tomorrow at 3pm every weekday !high #health"])
        showView("Inbox")
        openPage("Call the dentist")

        let labels = [
            "Mark as done", "Folder: Inbox", "When: Tomorrow", "Time: 3:00pm", "Reminders: 10 min",
            "Repeat: Every weekday", "Priority: High", "Tags: #health",
        ]
        let chips = labels.map(detailOnScreen)
        for (earlier, later) in zip(chips, chips.dropFirst()) {
            let isSameLine = abs(earlier.midY - later.midY) < 4
            XCTAssertTrue(isSameLine ? earlier.midX < later.midX : earlier.midY < later.midY, "\(earlier) then \(later)")
        }
        for (label, chip) in zip(labels, chips) {
            XCTAssertGreaterThanOrEqual(chip.height, 44, label)
            XCTAssertGreaterThanOrEqual(chip.width, 44, label)
        }
    }

    // qa: IOS-341:3
    func testAPageWithEverythingSetKeepsItsChipsToTwoRows() {
        launch(inFolders: ["Health": ["Call the dentist tomorrow at 3pm every weekday !high #health #family"]])
        showView("Health")
        openPage("Call the dentist")

        assertTwoRowsOfChips()
        for said in ["Folder: Health", "When: Tomorrow", "Time: 3:00pm", "Repeat: Every weekday", "Priority: High"] {
            XCTAssertTrue(app.buttons[said].firstMatch.exists, said)
        }
        XCTAssertTrue(tagsChip(saying: ["health", "family"]).exists, "every tag is said, shown or counted")
    }

    // qa: IOS-341:3
    func testAPageWithEightTagsNamesSomeAndATapOnTheCountOpensThemAll() {
        let tags = ["trip", "packing", "family", "errands", "summer", "lists", "car", "beach"]
        let line = "Pack for the trip tomorrow " + tags.map { "#\($0)" }.joined(separator: " ")
        launch(inFolders: ["Travel": [line]])
        showView("Travel")
        openPage("Pack for the trip")

        assertTwoRowsOfChips()
        let count = tagsChip(saying: tags)
        XCTAssertTrue(count.exists, "every tag is said, shown or counted")
        XCTAssertLessThan(count.frame.width, 70, "by the count, which comes last")
        count.tap()
        XCTAssertTrue(app.navigationBars["Tags"].exists(within: 5), "a tap on the count opens the Tags sheet")
    }

    // qa: IOS-341:3
    func testALongFolderAndATimeRangeStillTakeTwoRowsAndTagsStayInTheMenu() {
        let folder = "Kitchen and bathroom renovation"
        launch(inFolders: [
            folder: ["Review the invoices tomorrow 3-4:30pm every 2 weeks !urgent #invoices #renovation #money"]
        ])
        showView(folder)
        openPage("Review the invoices")

        assertTwoRowsOfChips()
        for said in ["Folder: \(folder)", "Time: 3–4:30pm", "Repeat: Every 2 weeks", "Priority: Urgent"] {
            XCTAssertTrue(app.buttons[said].firstMatch.exists, said)
        }
        XCTAssertTrue(tagsChip(saying: ["invoices", "renovation", "money"]).exists, "tags are said though none is drawn")

        app.buttons["Page options"].firstMatch.tap()
        tapInMenu(app.buttons["Tags…"].firstMatch)
        XCTAssertTrue(app.navigationBars["Tags"].exists(within: 5), "and the page's menu opens them")
    }

    private static let twoRowsOfChips: CGFloat = 30 + 6 + 30
    private static let roomUnderTheChips: CGFloat = 16

    private func assertTwoRowsOfChips(file: StaticString = #filePath, line: UInt = #line) {
        let top = detailOnScreen("Mark as done").insetBy(dx: 7, dy: 7).minY
        let words = app.webViews.firstMatch
        XCTAssertTrue(words.exists(within: Self.timeout), file: file, line: line)
        XCTAssertEqual(
            words.settledFrame().minY - top, Self.twoRowsOfChips + Self.roomUnderTheChips, accuracy: 3,
            "the page's words start under the second row", file: file, line: line)
    }

    private func tagsChip(saying tags: [String]) -> XCUIElement {
        let namesEach = tags.map { NSPredicate(format: "label CONTAINS %@", "#\($0)") }
        let isTags = NSPredicate(format: "label BEGINSWITH 'Tags: '")
        return app.buttons.matching(NSCompoundPredicate(andPredicateWithSubpredicates: [isTags] + namesEach)).firstMatch
    }

    // qa: IOS-261:2
    func testAPriorityIsSetFromAPageThatHasNone() {
        launch(with: ["Garden ideas"])
        showView("Inbox")
        openPage("Garden ideas")
        XCTAssertFalse(app.buttons["Add time"].exists, "a page with no date has no time to set")

        app.buttons["Priority: No priority"].firstMatch.tap()
        tapInMenu(app.buttons["High"].firstMatch)

        XCTAssertTrue(app.buttons["Priority: High"].exists(within: 5))
        XCTAssertEqual(storedPriority(titled: "Garden ideas"), "2")
    }

    // qa: IOS-262
    func testTheStatusChipCompletesAndReopensAPage() {
        launch(with: ["Pack the lunch"])
        showView("Inbox")
        openPage("Pack the lunch")

        let open = statusChip("Mark as done")
        XCTAssertEqual(open?.value as? String, "Open")
        open?.tap()
        wait(until: { self.pageColumn("status", titled: "Pack the lunch") == "done" })
        let done = statusChip("Mark as not done")
        XCTAssertEqual(done?.value as? String, "Done")
        done?.tap()
        wait(until: { self.pageColumn("status", titled: "Pack the lunch") == "not_started" })
        XCTAssertEqual(statusChip("Mark as done")?.value as? String, "Open")
    }

    /// XCTest also finds the checkboxes of the list behind the page.
    private func statusChip(_ label: String) -> XCUIElement? {
        let buttons = app.buttons.matching(identifier: label)
        wait(until: { buttons.allElementsBoundByIndex.contains(where: \.isHittable) })
        return buttons.allElementsBoundByIndex.last(where: \.isHittable)
    }

    private func detailOnScreen(_ label: String) -> CGRect {
        statusChip(label)?.frame ?? .zero
    }

    private static let standupComesFromACalendar = """
        INSERT INTO sync_account (id, provider, display_name, auth_kind, created_at, updated_at)
        VALUES ('account', 'caldav', 'Work', 'basic', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
        INSERT INTO page_sync (id, page_id, account_id, provider, calendar_id, external_id, ical_uid, created_at)
        SELECT 'link', id, 'account', 'caldav', 'work', 'standup', 'standup', created_at
        FROM pages WHERE title = 'Standup'
        """

    private func storedBody(of title: String, contains text: String) -> Bool {
        storedBody(titled: title)?.contains(text) ?? false
    }

    private func bodyText(_ text: String) -> XCUIElement {
        app.webViews.firstMatch.staticTexts[text]
    }

    private func assertHasKeyboardFocus(_ field: XCUIElement) {
        wait(until: { (field.value(forKey: "hasKeyboardFocus") as? Bool) ?? false })
    }

    private static let refuseEveryEdit =
        "CREATE TRIGGER refuse BEFORE UPDATE ON pages BEGIN SELECT RAISE(ABORT, 'refused'); END"

    /// Clears the alert that says a save failed, and any that another try raises.
    private func dismissFailures(file: StaticString = #filePath, line: UInt = #line) {
        let failure = app.alerts.firstMatch
        XCTAssertTrue(failure.exists(within: Self.timeout), "a save that failed is said", file: file, line: line)
        repeat { failure.buttons["OK"].tap() } while failure.exists(within: 2)
    }

    // qa: IOS-231:4
    func testWordsThatCouldNotBeSavedAreSavedOnComingBackWithNothingMoreTyped() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        tapIntoBody()
        alterWorkspace(Self.refuseEveryEdit)
        app.typeText("Pack the charger")
        dismissFailures()
        XCTAssertFalse(storedBody(of: "Trip notes", contains: "Pack the charger"))

        alterWhileAway("DROP TRIGGER refuse")

        wait(until: { self.storedBody(of: "Trip notes", contains: "Pack the charger") })
        XCTAssertTrue(bodyText("Pack the charger").exists)
    }

    // qa: IOS-231:4
    func testWordsAndATitleThatCouldNotBeSavedOutliveTheirPageAndAreSavedOnComingBack() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        textInput("Title").coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        alterWorkspace(Self.refuseEveryEdit)
        app.typeText(" for Lisbon")
        dismissFailures()
        tapIntoBody()
        dismissFailures()
        app.typeText("Pack the charger")
        dismissFailures()
        app.navigationBars.buttons["Back"].tap()
        dismissFailures()
        assertRowExists("Trip notes")

        alterWhileAway("DROP TRIGGER refuse")

        wait(until: { self.storedBody(of: "Trip notes for Lisbon", contains: "Pack the charger") })
        assertRowExists("Trip notes for Lisbon")
    }

    // qa: IOS-307
    func testATagThatCantBeSavedLeavesTheSheetOpenWithoutIt() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        app.buttons["Tags: No tags"].firstMatch.tap()
        let entry = app.textFields["Add a tag"].firstMatch
        XCTAssertTrue(entry.exists(within: 5))

        entry.tap()
        failTheSaveOf("tags") { entry.typeText("travel\n") }
        XCTAssertTrue(app.navigationBars["Tags"].exists, "the sheet is still there to try again")
        XCTAssertFalse(app.buttons["Remove travel"].exists, "and doesn't show a tag the page hasn't got")

        entry.tap()
        entry.typeText("travel\n")
        XCTAssertTrue(app.buttons["Remove travel"].exists(within: 5))
        wait(until: { self.storedTags(titled: "Trip notes")?.contains("travel") ?? false })
    }

    // qa: IOS-308
    func testATimeCanBeSetOverADayThatCantBeRead() {
        launch(with: ["Trip notes today at 3pm"])
        openPage("Trip notes")
        XCTAssertTrue(app.buttons["Time: 3:00pm"].exists(within: 5))
        alterWorkspace("ALTER TABLE page_schedules RENAME TO page_schedules_away")

        app.buttons["Time: 3:00pm"].firstMatch.tap()
        dismissTheFailure()
        let note = app.staticTexts["Couldn’t load the day’s other pages"].firstMatch
        XCTAssertTrue(note.exists(within: 5), "an empty day isn't taken for a free one")

        alterWorkspace("ALTER TABLE page_schedules_away RENAME TO page_schedules")
        app.buttons["Try again"].firstMatch.tap()
        XCTAssertTrue(note.isGone(within: 5))
    }

    /// Refuses every write to a page's column while `typing` is saved, until the app has said so.
    private func failTheSaveOf(_ column: String, typing: () -> Void) {
        alterWorkspace(
            "CREATE TRIGGER refuse BEFORE UPDATE OF \(column) ON pages BEGIN SELECT RAISE(ABORT, 'refused'); END")
        typing()
        let failure = app.alerts.firstMatch
        XCTAssertTrue(failure.exists(within: Self.timeout), "a save that failed is said")
        alterWorkspace("DROP TRIGGER refuse")
        failure.buttons["OK"].tap()
        XCTAssertTrue(failure.isGone(within: Self.timeout))
    }

    /// A page whose body is one photo, as if it had arrived from another device.
    private func leavePhoto(named name: String, inPage title: String) throws {
        let assets = workspaceDirectory.appendingPathComponent("assets", isDirectory: true)
        try FileManager.default.createDirectory(at: assets, withIntermediateDirectories: true)
        let photo = UIGraphicsImageRenderer(size: CGSize(width: 400, height: 300)).pngData { context in
            UIColor.systemTeal.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 400, height: 300))
        }
        try photo.write(to: assets.appendingPathComponent(name))

        let path = "assets/\(name)"
        alterWhileAway(
            """
            INSERT INTO page_chunks (page_id, chunk_id, ord, body)
            SELECT id, 'photo', 1024,
                '[{"type":"image","attrs":{"src":"\(path)","alt":"Harbour","data-asset-path":"\(path)"}},{"type":"paragraph"}]'
            FROM pages WHERE title = '\(title)'
            """)
    }

    /// The bar slides in, and a tap aimed while it moves misses.
    private func tapRestoreInTheBar() {
        let restore = app.buttons["Restore"].firstMatch
        restore.settledFrame()
        restore.tap()
    }

    private func openPageAlteredElsewhere(_ title: String, from line: String, _ sql: String) {
        launch(with: [line])
        openPage(title)
        alterWhileAway(sql)
    }
}
