import XCTest

/// What is still there once the app is killed in the foreground, as a crash or iOS short of memory
/// ends it: nothing gets to save on the way out.
final class KilledTests: PikosUITestCase {
    func testWordsTypedInTheBodyAreThereAfterTheAppIsKilled() {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        tapIntoBody()
        app.typeText("Pack the charger and")
        wait(until: { self.storedBody(titled: "Trip notes")?.contains("Pack the charger and") ?? false })

        killAndRelaunch()

        openPage("Trip notes")
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the charger and"].exists(within: Self.timeout),
            "the page opens with the words")
    }

    func testATitleAndSubtitleTypedWithoutAPauseAreSavedAsTheyGo() throws {
        launch(with: ["Trip notes today"])
        openPage("Trip notes")
        let id = try XCTUnwrap(pageId(titled: "Trip notes"))
        let words = String(repeating: " and then on to Lisbon", count: 5)

        textInput("Title").coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        app.typeText(words)
        kill()
        let title = try XCTUnwrap(pageColumn("title", where: "id", is: id))
        XCTAssertGreaterThan(title.count, "Trip notes".count, "the title was saved while it was typed")
        XCTAssertTrue("Trip notes\(words)".hasPrefix(title), "up to a moment before the end")

        app.launch()
        openPage(title)
        XCTAssertEqual(textInput("Title").value as? String, title)
        textInput("Subtitle").tap()
        app.typeText(words)
        kill()
        let subtitle = try XCTUnwrap(pageColumn("subtitle", where: "id", is: id), "the subtitle was saved while it was typed")
        XCTAssertFalse(subtitle.isEmpty)
        XCTAssertTrue(words.dropFirst().hasPrefix(subtitle), "up to a moment before the end")

        app.launch()
        openPage(title)
        XCTAssertEqual(textInput("Subtitle").value as? String, subtitle)
    }

    func testAPageBeingWrittenInQuickAddIsOfferedAgainAfterTheAppIsKilled() {
        app.buttons["New page"].firstMatch.tap()
        let line = textInput("What needs doing?")
        XCTAssertTrue(line.exists(within: Self.timeout))
        line.tap()
        line.typeText("Trip notes today")
        wait(until: { self.keptDraft().contains("Trip notes today") })
        let subtitle = textInput("Subtitle")
        subtitle.tap()
        subtitle.typeText("For the weekend")
        wait(until: { self.keptDraft().contains("For the weekend") })
        tapIntoBody()
        app.typeText("Pack the charger")
        wait(until: { self.keptDraft().contains("Pack the charger") })

        killAndRelaunch()

        XCTAssertNil(pageId(titled: "Trip notes"), "nothing is added until Add")
        app.buttons["New page"].firstMatch.tap()
        XCTAssertTrue(textInput("What needs doing?").exists(within: Self.timeout))
        XCTAssertEqual(textInput("What needs doing?").value as? String, "Trip notes today")
        XCTAssertEqual(textInput("Subtitle").value as? String, "For the weekend")
        XCTAssertTrue(
            app.webViews.firstMatch.staticTexts["Pack the charger"].exists(within: Self.timeout), "with its body")
        app.buttons["Add"].firstMatch.tap()
        assertRowExists("Trip notes")
        wait(until: { self.keptDraft().isEmpty })

        killAndRelaunch()

        app.buttons["New page"].firstMatch.tap()
        XCTAssertTrue(textInput("Subtitle").exists(within: Self.timeout))
        XCTAssertNotEqual(textInput("Subtitle").value as? String, "For the weekend", "an added page isn't offered")
    }

    func testATickIsWholeWhenTheAppIsKilledRightAfterIt() throws {
        launch(with: ["Buy milk today", "Water the plants every day"])
        assertRowExists("Buy milk")

        row(titled: "Buy milk").buttons["Mark as done"].firstMatch.tap()
        kill()

        let isDone = pageColumn("status", titled: "Buy milk") == "done"
        XCTAssertEqual(pageColumn("completed_at", titled: "Buy milk") != nil, isDone, "a finished page says when")

        app.launch()
        assertRowExists("Water the plants")
        XCTAssertEqual(row(titled: "Buy milk").exists, !isDone, "the list agrees with what was saved")
    }

    func testAPageDraggedToANewTimeHasADateWhenTheAppIsKilledRightAfterIt() {
        launch(with: ["Call the bank today at 11:59pm"], animated: true)
        showView("Inbox")
        let title = app.collectionViews.staticTexts["Call the bank"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        let before = scheduledStart(titled: "Call the bank")
        let window = app.windows.firstMatch.frame

        TouchPath(stops: [
            .init(point: CGPoint(x: title.frame.midX, y: title.frame.midY), hold: 1.2),
            besideTheMenu(of: title),
            .init(point: CGPoint(x: window.width * 0.6, y: window.height * 0.8), hold: 0.8),
        ]).perform()
        wait(until: { self.scheduledStart(titled: "Call the bank") != before })
        kill()

        XCTAssertNotNil(scheduledStart(titled: "Call the bank"))
    }

    func testAPhotoAddedJustBeforeTheAppIsKilledIsNeverMissingFromItsPage() throws {
        launch(with: ["Trip notes today"])

        addAPhoto(to: "Trip notes")
        wait(until: { !self.photosOnDisk().isEmpty })
        kill()

        XCTAssertTrue(photosNamed(inPage: "Trip notes").isSubset(of: photosOnDisk()), "the page names no missing photo")

        app.launch()
        addAPhoto(to: "Trip notes")
        wait(until: { !self.photosNamed(inPage: "Trip notes").isEmpty })
        killAndRelaunch()

        XCTAssertTrue(photosNamed(inPage: "Trip notes").isSubset(of: photosOnDisk()), "the page names no missing photo")
        openPage("Trip notes")
        XCTAssertTrue(app.webViews.buttons["Open photo"].firstMatch.exists(within: Self.timeout), "and shows the one it has")
    }

    func testARestoreCutOffByAKillLeavesOneWorkspaceOrTheOtherWithItsPhotos() throws {
        launch(with: ["Trip notes today"])
        let backups = try appDocuments().appendingPathComponent("Backups", isDirectory: true)
        try? FileManager.default.removeItem(at: backups)
        addAPhoto(to: "Trip notes")
        wait(until: { !self.photosNamed(inPage: "Trip notes").isEmpty })
        killAndRelaunch()
        backUpToFiles()
        quickAdd("Made after the backup")
        XCTAssertNotNil(pageId(titled: "Made after the backup"), "the page is in the workspace")

        restoreTheBackup()
        killAndRelaunch()

        openPage("Trip notes")
        XCTAssertTrue(app.webViews.buttons["Open photo"].firstMatch.exists(within: Self.timeout), "the page shows its photo")
        XCTAssertTrue(photosNamed(inPage: "Trip notes").isSubset(of: photosOnDisk()), "the page names no missing photo")
    }

    // qa: IOS-327
    func testAFocusSessionCutOffByAKillStopsCountingOnceTheAppOpensAgain() {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let counting = springboard.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS 'Essay draft'")).firstMatch
        launch(with: ["Essay draft today"])
        openPage("Essay draft")
        app.buttons["Start timing this page"].tap()
        XCTAssertTrue(app.buttons["Stop timing"].exists(within: Self.timeout))
        kill()
        openTheLockScreen(on: springboard)
        XCTAssertTrue(counting.exists(within: Self.timeout), "the system goes on counting for an app that is gone")

        app.launch()
        XCTAssertTrue(
            app.staticTexts["Pikos closed during a focus session, so it wasn’t recorded."].exists(within: Self.timeout),
            "the lost session isn't passed over in silence")
        openTheLockScreen(on: springboard)

        XCTAssertTrue(counting.isGone(within: Self.timeout), "nothing counts once Pikos has opened again")
    }

    /// Pulled down over the home screen, where a focus session shows sooner than in the Dynamic Island.
    private func openTheLockScreen(on springboard: XCUIApplication) {
        XCUIDevice.shared.press(.home)
        let safari = springboard.icons["Safari"].firstMatch
        XCTAssertTrue(safari.waitForHittable(), "the home screen is up")
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0))
            .press(forDuration: 0.1, thenDragTo: springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.9)))
        wait(until: { !safari.isHittable })
    }

    private func addAPhoto(to title: String) {
        openPage(title)
        tapIntoBody()
        let insertPhoto = app.buttons["Insert photo"].firstMatch
        XCTAssertTrue(insertPhoto.exists(within: Self.timeout), "the formatting bar is up")
        // The bar slides up as the page takes the caret, and a tap on the way lands under the button.
        insertPhoto.settledFrame()
        insertPhoto.tap()
        let photo = app.images.matching(NSPredicate(format: "label BEGINSWITH 'Photo'")).firstMatch
        // A simulator Xcode has just copied indexes its photos before the picker shows any.
        XCTAssertTrue(photo.exists(within: 60), "the picker has a photo")
        photo.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    private func photosOnDisk() -> Set<String> {
        workspaceFiles(in: "assets")
    }

    private func photosNamed(inPage title: String) -> Set<String> {
        let body = storedBody(titled: title) ?? ""
        return Set(body.matches(of: /assets\/([0-9a-z.-]+)/).map { String($0.output.1) })
    }

    /// The Quick Add draft on disk, empty when there is none.
    private func keptDraft() -> String {
        workspaceText(in: "quick-add-draft.json") ?? ""
    }
}
