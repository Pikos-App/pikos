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

    /// The Quick Add draft on disk, empty when there is none.
    private func keptDraft() -> String {
        workspaceText(in: "quick-add-draft.json") ?? ""
    }
}
