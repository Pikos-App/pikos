import XCTest

/// Random moves from a seed, with the workspace file checked after each one for a page lost or doubled,
/// words lost, a repeat that broke, and anything left belonging to nothing.
///
/// `scripts/ios-ui-test.sh` says how to pick the seed and the number of moves.
final class RandomMovesTests: PikosUITestCase {
    // A slow simulator would otherwise take Undo away before the move that uses it.
    override class var launchEnvironment: [String: String] { ["PIKOS_NOTICE_WAITS": "1"] }

    /// Read in `record`, which XCTest declares outside the main actor.
    private nonisolated(unsafe) var progress: String?
    private var expected = ExpectedPages()
    private var firstDays: [String: Date] = [:]
    private var pagesAtStart = 0

    func testRandomMovesLoseNothing() throws {
        let environment = ProcessInfo.processInfo.environment
        let seed = try XCTUnwrap(UInt64(environment["PIKOS_MOVES_SEED"] ?? "1"), "the seed is a whole number")
        let count = try XCTUnwrap(Int(environment["PIKOS_MOVES"] ?? "15"), "the number of moves is a whole number")
        let moves = RandomMoves.planned(seed: seed, count: count)

        startOnTheInbox()
        for (index, move) in moves.enumerated() {
            let name = "Move \(index + 1) of \(count): \(move)"
            progress = "seed \(seed), \(name)"
            XCTContext.runActivity(named: name) { _ in makeAndCheck(move) }
        }
        progress = "seed \(seed), after its \(count) moves"

        killAndRelaunch()
        checkTheWorkspace()
        showView("Inbox")
        for page in expected.open { assertRowExists(page.title) }
    }

    func testASeedAlwaysStandsForTheSameMoves() {
        let moves = RandomMoves.planned(seed: 7, count: 200)

        XCTAssertEqual(moves, RandomMoves.planned(seed: 7, count: 200))
        XCTAssertNotEqual(moves, RandomMoves.planned(seed: 8, count: 200))
    }

    func testEachKindOfDamageIsCaught() {
        startOnTheInbox()
        makeAndCheck(.add("Amber badger", repeatsDaily: false))
        makeAndCheck(.type("harbor", into: "Amber badger"))
        makeAndCheck(.add("Coral badger", repeatsDaily: true))
        makeAndCheck(.tick("Coral badger"))
        kill()

        alterWorkspace("UPDATE page_chunks SET body = replace(body, 'harbor', '')")
        XCTAssertEqual(problems(), ["“Amber badger” lost its words: harbor"])

        alterWorkspace("DELETE FROM pages WHERE title = 'Coral badger' AND status = 'done'")
        XCTAssertTrue(problems().contains("“Coral badger” has 0 finished dates, not 1"), "\(problems())")

        alterWorkspace("DELETE FROM page_recurrence_rules")
        XCTAssertTrue(problems().contains("“Coral badger” no longer repeats"), "\(problems())")

        alterWorkspace("DELETE FROM pages WHERE title = 'Amber badger'")
        XCTAssertTrue(problems().contains("“Amber badger” is in the workspace 0 times"), "\(problems())")
        XCTAssertTrue(problems().contains { $0.hasPrefix("page_chunks has a row whose pages row is gone") }, "\(problems())")
    }

    /// Every failure says how to make it again, those in the shared helpers included.
    override func record(_ issue: XCTIssue) {
        var issue = issue
        if let progress { issue.compactDescription = "\(progress): \(issue.compactDescription)" }

        super.record(issue)
    }

    private func startOnTheInbox() {
        launch()
        showView("Inbox")
        pagesAtStart = storedRows("SELECT id FROM pages")?.count ?? 0
        XCTAssertGreaterThan(pagesAtStart, 0, "a new workspace has its lessons")
    }

    // MARK: - Making a move

    private func makeAndCheck(_ move: RandomMove) {
        make(move)
        expected.apply(move)

        checkTheWorkspace()
        XCTAssertEqual(app.state, .runningForeground, "the app is still running")
        XCTAssertFalse(app.alerts.firstMatch.exists, "no failure is said")
    }

    private func make(_ move: RandomMove) {
        switch move {
        case .add(let title, let repeatsDaily):
            firstDays[title] = Date()
            quickAdd(repeatsDaily ? "\(title) every day" : title)
            assertRowExists(title)
        case .type(let word, let title):
            type(word, into: title)
        case .tick(let title):
            row(titled: title).buttons["Mark as done"].firstMatch.tap()
        case .delete(let title):
            delete(title)
        case .undoDelete(let title):
            app.buttons["Undo"].firstMatch.tap()
            assertRowExists(title)
        case .restore(let title):
            restore(title)
        case .search(let title):
            search(for: title)
        case .background:
            XCUIDevice.shared.press(.home)
            XCTAssertTrue(app.wait(for: .runningBackground, timeout: Self.timeout), "the app is put away")
            app.activate()
            app.windows.firstMatch.settledFrame()
        case .kill:
            killAndRelaunch()
            showView("Inbox")
        }
    }

    private func type(_ word: String, into title: String) {
        openPage(title)
        tapIntoBody()
        // The space keeps the keyboard from reading this word and the one before as one to correct.
        app.typeText(" \(word)")
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.waitForHittable(), "Back returns to the list")
    }

    private func delete(_ title: String) {
        let repeats = expected.open.contains { $0.title == title && $0.repeatsDaily }
        deleteFromTheInbox(title)
        if repeats {
            let allDates = app.buttons["Delete all dates"].firstMatch
            XCTAssertTrue(allDates.exists(within: 5), "a repeating page asks which dates")
            allDates.tap()
        }

        XCTAssertTrue(row(titled: title).isGone(within: Self.timeout), "the page leaves the list")
    }

    private func restore(_ title: String) {
        app.buttons["Switch view"].firstMatch.tap()
        app.buttons["Trash"].firstMatch.tap()
        let trash = app.navigationBars["Trash"]
        XCTAssertTrue(trash.exists(within: Self.timeout), "the trash opens")
        let restore = row(titled: title).buttons["Restore"].firstMatch
        XCTAssertTrue(restore.exists(within: Self.timeout), "the trash holds the page")
        restore.tap()
        XCTAssertTrue(app.staticTexts["Restored “\(title)” to Inbox"].exists(within: Self.timeout))

        trash.buttons["Done"].tap()
        XCTAssertTrue(trash.isGone(within: Self.timeout), "the trash closes")
        assertRowExists(title)
    }

    private func search(for title: String) {
        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout), "search opens")
        field.typeText(title.lowercased())
        let result = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", title)).firstMatch
        XCTAssertTrue(result.waitForHittable(), "search finds the page")

        app.navigationBars.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(field.isGone(within: Self.timeout), "Back closes search")
    }

    // MARK: - Checking the workspace

    /// Waits first, since a move's write can land after the screen shows it.
    private func checkTheWorkspace() {
        let deadline = Date().addingTimeInterval(10)
        var found = problems()
        while !found.isEmpty && Date() < deadline {
            Thread.sleep(forTimeInterval: 0.1)
            found = problems()
        }

        XCTAssertTrue(found.isEmpty, found.joined(separator: "; "))
    }

    private struct StoredPage {
        let status: String?
        let isInTrash: Bool
        let finishedAt: String?
        let day: String?
        let rule: String?
        let body: String

        init(_ columns: [String?]) {
            status = columns[0]
            isInTrash = columns[1] != nil
            finishedAt = columns[2]
            day = columns[3]
            rule = columns[4]
            body = columns[5] ?? ""
        }
    }

    private func storedPages(titled title: String) -> [StoredPage]? {
        storedRows(
            """
            SELECT status, deleted_at, completed_at, scheduled_start,
                (SELECT rrule FROM page_recurrence_rules r WHERE r.page_id = pages.id),
                (SELECT group_concat(body, '') FROM page_chunks c WHERE c.page_id = pages.id)
            FROM pages WHERE title = ?1 ORDER BY scheduled_start
            """, title)?.map(StoredPage.init)
    }

    private func problems() -> [String] {
        var found = expected.pages.flatMap { page -> [String] in
            guard let stored = storedPages(titled: page.title) else { return ["the workspace can't be read"] }

            return page.repeatsDaily ? problems(ofRepeating: page, stored) : problems(of: page, stored)
        }

        let expectedCount = expected.pages.reduce(pagesAtStart) { $0 + 1 + $1.finishedDates.count }
        let count = storedRows("SELECT id FROM pages")?.count
        if count != expectedCount { found.append("the workspace has \(count ?? 0) pages, not \(expectedCount)") }

        return found + orphans()
    }

    private func problems(of page: ExpectedPages.ExpectedPage, _ stored: [StoredPage]) -> [String] {
        guard let only = stored.first, stored.count == 1 else {
            return ["“\(page.title)” is in the workspace \(stored.count) times"]
        }

        var found = placeProblems(of: page, only) + lostWords(page.words, in: only, of: page)
        let isDone = page.place == .done
        if only.status != (isDone ? "done" : "not_started") || (only.finishedAt != nil) != isDone {
            found.append("“\(page.title)” is \(only.status ?? "without a status"), finished \(only.finishedAt ?? "never")")
        }

        return found
    }

    /// A repeating page is one page on its next open date, and one finished page for each date ticked.
    private func problems(ofRepeating page: ExpectedPages.ExpectedPage, _ stored: [StoredPage]) -> [String] {
        let series = stored.filter { $0.rule != nil }
        guard let next = series.first, series.count == 1 else {
            return [series.isEmpty ? "“\(page.title)” no longer repeats" : "“\(page.title)” repeats \(series.count) times over"]
        }

        let start = firstDays[page.title] ?? Date()
        var found = placeProblems(of: page, next) + lostWords(page.words, in: next, of: page)
        let nextDay = storedDay(page.finishedDates.count, after: start)
        if next.day != nextDay || next.status != "not_started" {
            found.append("“\(page.title)” is \(next.status ?? "without a status") on \(next.day ?? "no day"), not open on \(nextDay)")
        }

        let finished = stored.filter { $0.rule == nil }
        guard finished.count == page.finishedDates.count else {
            return found + ["“\(page.title)” has \(finished.count) finished dates, not \(page.finishedDates.count)"]
        }

        for (index, (date, words)) in zip(finished, page.finishedDates).enumerated() {
            let day = storedDay(index, after: start)
            let isFinished = date.status == "done" && date.finishedAt != nil && !date.isInTrash
            if date.day != day || !isFinished { found.append("“\(page.title)” isn't finished on \(day)") }
            found += lostWords(words, in: date, of: page)
        }

        return found
    }

    private func placeProblems(of page: ExpectedPages.ExpectedPage, _ stored: StoredPage) -> [String] {
        let belongsInTrash = page.place == .trash
        if stored.isInTrash == belongsInTrash { return [] }

        return ["“\(page.title)” is \(belongsInTrash ? "not " : "")in the trash"]
    }

    private func lostWords(_ words: [String], in stored: StoredPage, of page: ExpectedPages.ExpectedPage) -> [String] {
        let lost = words.filter { !stored.body.contains($0) }
        return lost.isEmpty ? [] : ["“\(page.title)” lost its words: \(lost.joined(separator: ", "))"]
    }

    private func orphans() -> [String] {
        guard let broken = storedRows("PRAGMA foreign_key_check"), let damage = storedRows("PRAGMA integrity_check"),
            let undated = storedRows(
                """
                SELECT title FROM pages WHERE scheduled_start IS NOT NULL
                    AND NOT EXISTS (SELECT 1 FROM page_schedules s WHERE s.page_id = pages.id)
                    AND NOT EXISTS (SELECT 1 FROM page_recurrence_rules r WHERE r.page_id = pages.id)
                """)
        else { return ["the workspace can't be checked"] }

        let fileDamage = damage.compactMap { $0.first ?? nil }.filter { $0 != "ok" }
        return broken.map { "\(($0[0]) ?? "a table") has a row whose \($0[2] ?? "owner") row is gone" }
            + fileDamage.map { "the file is damaged: \($0)" }
            + undated.map { "“\($0[0] ?? "")” has a date no schedule holds" }
    }
}
