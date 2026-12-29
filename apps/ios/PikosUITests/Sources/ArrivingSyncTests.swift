import XCTest

/// Pikos in use while another device's pages pour in from iCloud.
final class ArrivingSyncTests: PikosUITestCase {
    private static let arriving = 10_000

    override class var launchEnvironment: [String: String] { ["PIKOS_SYNC_ARRIVING": "\(arriving)"] }

    // qa: IOS-273
    func testQuickAddTakesLettersWhileALargeSyncRuns() throws {
        launch()
        XCTAssertNoThrow(try Data().write(to: workspaceDirectory.appendingPathComponent("waited.txt")))
        let arrival = expectation(for: NSPredicate { _, _ in self.arrived > 0 }, evaluatedWith: nil)
        wait(for: [arrival], timeout: 60)

        app.buttons["New page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout), "quick add opens")
        input.typeText("Book the ferry for the summer today")
        let arrivedByTheLastLetter = arrived

        XCTAssertEqual(input.value as? String, "Book the ferry for the summer today", "every letter is there")
        XCTAssertLessThan(arrivedByTheLastLetter, Self.arriving, "the sync was still running")
        let waits = workspaceText(in: "waited.txt") ?? ""
        print("WAIT with \(arrivedByTheLastLetter) pages in: \(waits)")
        let keyboardWait = waits.split(separator: "\n").first { $0.hasPrefix("start a page ") }
            .flatMap { $0.split(separator: " ").last }.flatMap { Int($0) }
        XCTAssertLessThan(try XCTUnwrap(keyboardWait, "the keyboard came up"), 1000, "ms from New page to the keyboard")

        app.buttons["Add"].firstMatch.tap()
        let saved = expectation(
            for: NSPredicate { _, _ in self.pageId(titled: "Book the ferry for the summer") != nil }, evaluatedWith: nil)
        wait(for: [saved], timeout: Self.timeout)
    }

    private var arrived: Int {
        let rows = storedRows("SELECT count(*) FROM pages WHERE title LIKE ?1", "From iCloud %")
        return rows?.first?.first?.flatMap { Int($0) } ?? 0
    }
}
