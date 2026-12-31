import SQLite3
import XCTest

/// Shared setup for every UI test: a freshly launched app over a workspace of its own, empty but for
/// the pages the test starts with.
///
/// Each test gets its own directory, handed to the app through `WorkspaceLocation.workspaceOverrideKey`,
/// the one seam `XCUIApplication` has. A test that inherits the last one's state fails in an
/// order-dependent way, and without the override every test would open the one App Group container.
///
/// `@MainActor` because every `XCUIApplication` member is; subclasses inherit it.
@MainActor
class PikosUITestCase: XCTestCase {
    /// The app, launched with no pages if the test hasn't called `launch` yet.
    var app: XCUIApplication {
        if !hasLaunched { launch() }
        return preparedApp
    }

    private var preparedApp: XCUIApplication!
    private var hasLaunched = false
    private(set) var workspaceDirectory: URL!

    /// Long enough for a first launch that runs migrations on a cold simulator,
    /// short enough that a hang fails the job rather than occupying it.
    static let timeout: TimeInterval = 30

    /// Added to every launch, before the workspace is first opened.
    class var launchEnvironment: [String: String] { [:] }

    /// Whether every launch keeps its animations, for a class that looks at the app as a person sees it.
    class var alwaysAnimated: Bool { false }

    /// A workspace file to start from instead of an empty one, copied in before the first launch.
    class var startingWorkspace: URL? { nil }

    /// Whether the workspace is the App Group's own, emptied first, for a class about the widgets: they
    /// are another process, which no override reaches.
    class var usesAppGroup: Bool { false }

    /// For `launch(arguments:)`: the phone's settings outlive a test's workspace, and with them that an
    /// earlier test's Inbox held a page.
    static let inboxNeverUsed = ["-pikos.inboxHasHeld", "NO"]

    // The async pair rather than `setUpWithError`/`tearDownWithError`: an
    // override may add main-actor isolation only to an `async` method, and
    // everything below — the app handle included — is main-actor bound.
    override func setUp() async throws {
        try await super.setUp()
        // A failed assertion stops the test where it failed, rather than reporting later symptoms.
        continueAfterFailure = false

        workspaceDirectory = Self.usesAppGroup ? try emptiedAppGroup() : try temporaryWorkspace()
        if let template = Self.startingWorkspace {
            try FileManager.default.copyItem(
                at: template, to: workspaceDirectory.appendingPathComponent("pikos.sqlite"))
        }

        preparedApp = XCUIApplication()
        preparedApp.launchEnvironment["PIKOS_WORKSPACE_DIRECTORY"] = workspaceDirectory.path
        preparedApp.launchEnvironment["PIKOS_EDITOR_PROCESS_FILE"] = editorProcessFile.path
        preparedApp.launchEnvironment["PIKOS_NOTIFICATIONS"] = "allowed"
        // Tests that read the clock are tried at another hour by moving both processes to a time
        // zone where it is that hour: `TEST_RUNNER_TZ=Asia/Tokyo xcodebuild test …` sets the
        // runner's, and the app is handed the same one.
        if let zone = ProcessInfo.processInfo.environment["TZ"] { preparedApp.launchEnvironment["TZ"] = zone }
        for (key, value) in Self.launchEnvironment { preparedApp.launchEnvironment[key] = value }
    }

    /// Launch the app with these pages already there, each a line as Quick Add takes it. For pages a
    /// test only starts from: one about adding a page, or about how it arrives, types it with
    /// `quickAdd`.
    ///
    /// Animations are off unless `animated`, since after every touch XCTest waits for them to finish.
    /// A test about motion, a drag or how long a notice stays asks for them.
    ///
    /// A test with no pages to ask for needs no call, unless it acts on the phone before the app or
    /// needs animations.
    func launch(
        with pages: [String] = [], inFolders folders: [String: [String]] = [:], arguments: [String] = [],
        animated: Bool = false, plantedDaysAgo: Int = 0
    ) {
        XCTAssertFalse(hasLaunched, "pages are made at the first launch, which has already happened")
        hasLaunched = true
        if !pages.isEmpty || !folders.isEmpty {
            do {
                let request = try JSONEncoder().encode(StartingPages(pages: pages, folders: folders))
                preparedApp.launchEnvironment["PIKOS_START_PAGES"] = String(decoding: request, as: UTF8.self)
            } catch {
                XCTFail("couldn't write the test's starting pages: \(error)")
            }
        }
        if plantedDaysAgo > 0 {
            preparedApp.launchEnvironment["PIKOS_PLANTED_DAYS_AGO"] = String(plantedDaysAgo)
        }
        if !animated && !Self.alwaysAnimated { preparedApp.launchEnvironment["PIKOS_ANIMATIONS"] = "off" }
        preparedApp.launchArguments += arguments
        preparedApp.launch()
    }

    private struct StartingPages: Encodable {
        let pages: [String]
        let folders: [String: [String]]
    }

    override func tearDown() async throws {
        preparedApp = nil
        hasLaunched = false
        if let workspaceDirectory, !Self.usesAppGroup {
            // Best-effort: a simulator that will not give the directory up must
            // not fail a test that already passed.
            try? FileManager.default.removeItem(at: workspaceDirectory)
        }
        workspaceDirectory = nil
        try await super.tearDown()
    }

    private func temporaryWorkspace() throws -> URL {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("pikos-uitests", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        return directory
    }

    func emptiedAppGroup() throws -> URL {
        XCUIApplication().terminate()
        let group = try container("Shared/AppGroup", identifier: "group.app.pikos.dev")
        for name in try FileManager.default.contentsOfDirectory(atPath: group.path)
        where name.hasPrefix("pikos.sqlite") {
            try FileManager.default.removeItem(at: group.appendingPathComponent(name))
        }

        return group
    }

    /// The simulator's container for an app or an App Group. An App Group has one only once a build
    /// signed with its entitlement is installed, which `scripts/ios-ui-test.sh` makes.
    func container(_ kind: String, identifier: String) throws -> URL {
        let runner = URL(fileURLWithPath: NSHomeDirectory())
        let containers = runner.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let container = try FileManager.default
            .contentsOfDirectory(at: containers.appendingPathComponent(kind), includingPropertiesForKeys: nil)
            .first {
                let metadata = $0.appendingPathComponent(".com.apple.mobile_container_manager.metadata.plist")
                return NSDictionary(contentsOf: metadata)?["MCMMetadataIdentifier"] as? String == identifier
            }

        guard let container else { throw NoContainer(identifier: identifier) }

        return container
    }

    /// Thrown rather than asserted: an assertion that fails inside the async `setUp` hangs the run.
    private struct NoContainer: Error {
        let identifier: String
    }

    /// Go to the home screen, end the app as iOS ends a suspended one, and open it again.
    func endInBackgroundAndRelaunch() {
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: Self.timeout), "the app is put away")
        app.terminate()
        app.launch()
    }

    /// End the app with nothing run on the way out, as a crash or iOS short of memory does.
    /// `XCUIApplication.terminate` isn't that: the app may still hear that it is leaving.
    func kill(file: StaticString = #filePath, line: UInt = #line) {
        guard let process = app.value(forKey: "processID") as? pid_t, process > 1 else {
            XCTFail("the app isn't running", file: file, line: line)
            return
        }

        XCTAssertEqual(Darwin.kill(process, SIGKILL), 0, "the app's process ends", file: file, line: line)
        XCTAssertTrue(app.wait(for: .notRunning, timeout: Self.timeout), "the app is gone", file: file, line: line)
    }

    func killAndRelaunch(file: StaticString = #filePath, line: UInt = #line) {
        kill(file: file, line: line)
        app.launch()
    }

    private var editorProcessFile: URL { workspaceDirectory.appendingPathComponent("editor-process.txt") }

    /// End the open editor's web process, as iOS does when memory runs short, leaving the app running.
    func endEditorProcess(file: StaticString = #filePath, line: UInt = #line) {
        let written = try? String(contentsOf: editorProcessFile, encoding: .utf8)
        guard let process = written.flatMap(pid_t.init), process > 1 else {
            XCTFail("the editor hasn't said which process it runs in", file: file, line: line)
            return
        }

        try? FileManager.default.removeItem(at: editorProcessFile)
        XCTAssertEqual(Darwin.kill(process, SIGKILL), 0, "the editor's process ends", file: file, line: line)
    }

    /// Wait for an editor ended by `endEditorProcess` to have loaded again.
    func waitForTheEditorToReturn() {
        let path = editorProcessFile.path
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: Self.timeout))
        wait(until: { FileManager.default.fileExists(atPath: path) })
    }

    /// Create a page through quick add, the way a person would. It goes through the real sheet,
    /// because a page in the list proves the parse, the write and the refresh all happened.
    func quickAdd(_ line: String) {
        app.buttons["New page"].firstMatch.tap()

        let field = app.textViews["What needs doing?"].firstMatch
        let plain = app.textFields["What needs doing?"].firstMatch
        // The field is `TextField(axis: .vertical)`, which UIKit backs with a
        // text view on some versions and a text field on others. Asking for
        // both costs one query and survives the difference.
        let input = field.exists(within: 2) ? field : plain
        XCTAssertTrue(
            input.exists(within: Self.timeout), "quick add's field should be there")
        input.tap()
        input.typeText(line)
        // The first typing of a fresh simulator session can drop keystrokes, which titled the
        // first test's page wrongly in about half of full runs.
        if let typed = input.value as? String, typed != line {
            input.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: typed.count) + line)
        }
        XCTAssertEqual(input.value as? String, line, "quick add holds the line as typed")

        app.buttons["Add"].firstMatch.tap()
    }

    /// The row for a page, by its title.
    ///
    /// `containing` rather than an exact label: the row is one accessibility element combining title, date and tags.
    ///
    /// Check that a page left the list with this, not with its title's text: XCTest also finds the
    /// calendar hidden behind the list, where a finished page keeps its block.
    func row(titled title: String) -> XCUIElement {
        app.cells.containing(.staticText, identifier: title).firstMatch
    }

    func assertRowExists(_ title: String, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(
            app.staticTexts[title].exists(within: Self.timeout),
            message.isEmpty ? "expected a row for \(title)" : message,
            file: file, line: line)
    }

    /// Switch the page list to one of its views, through the title's switcher.
    func showView(_ name: String) {
        let switcher = app.buttons["Switch view"].firstMatch
        // A row's label carries its count after the name: "Inbox, 2".
        let row = app.buttons.matching(NSPredicate(format: "label == %@ OR label BEGINSWITH %@", name, "\(name), ")).firstMatch
        // A wide iPad's sidebar has the row on screen already, and no switcher.
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        if switcher.exists(within: isPad ? 5 : Self.timeout) {
            switcher.tap()
        } else {
            XCTAssertTrue(isPad, "the shell is on screen")
        }
        XCTAssertTrue(row.exists(within: Self.timeout), "the switcher lists \(name)")
        row.tap()
    }

    /// A page's id, read from the test's own workspace file, for tests that open a link to it.
    func pageId(titled title: String) -> String? {
        pageColumn("id", titled: title)
    }

    /// The day or time a page is scheduled for, read from the test's own workspace file.
    func scheduledStart(titled title: String) -> String? {
        pageColumn("scheduled_start", titled: title)
    }

    /// A page's stored priority, 0 for none, read from the test's own workspace file.
    func storedPriority(titled title: String) -> String? {
        pageColumn("priority", titled: title)
    }

    func storedRule(titled title: String) -> String? {
        pageColumn("(SELECT rrule FROM page_recurrence_rules r WHERE r.page_id = pages.id)", titled: title)
    }

    /// A page's tag names, comma-joined in no set order.
    func storedTags(titled title: String) -> String? {
        pageColumn(
            "(SELECT group_concat(t.name) FROM page_tags pt JOIN tags t ON t.id = pt.tag_id WHERE pt.page_id = pages.id)",
            titled: title)
    }

    /// A page's body as stored, for a test to look for its words in.
    func storedBody(titled title: String) -> String? {
        pageColumn("(SELECT group_concat(c.body) FROM page_chunks c WHERE c.page_id = pages.id)", titled: title)
    }

    func pageColumn(_ column: String, titled title: String) -> String? {
        pageColumn(column, where: "title", is: title)
    }

    func pageColumn(_ column: String, where key: String, is value: String) -> String? {
        storedRows("SELECT \(column) FROM pages WHERE \(key) = ?1 LIMIT 1", value)?.first?.first ?? nil
    }

    /// What a query finds in the test's own workspace file, nil when the file can't be read.
    func storedRows(_ sql: String, _ values: String...) -> [[String?]]? {
        var db: OpaquePointer?
        let file = workspaceDirectory.appendingPathComponent("pikos.sqlite")
        // A closed workspace has no log, and SQLite won't open one read-only unless told nobody is writing.
        let isClosed = !FileManager.default.fileExists(atPath: file.path + "-wal")
        let uri = file.absoluteString + (isClosed ? "?immutable=1" : "")
        defer { sqlite3_close(db) }
        guard sqlite3_open_v2(uri, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_URI, nil) == SQLITE_OK else { return nil }

        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else { return nil }
        defer { sqlite3_finalize(statement) }
        for (index, value) in values.enumerated() {
            sqlite3_bind_text(
                statement, Int32(index + 1), value, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        }

        var rows: [[String?]] = []
        var step = sqlite3_step(statement)
        while step == SQLITE_ROW {
            rows.append((0..<sqlite3_column_count(statement)).map { column in
                sqlite3_column_text(statement, column).map { String(cString: $0) }
            })
            step = sqlite3_step(statement)
        }

        return step == SQLITE_DONE ? rows : nil
    }

    /// The haptics the app has played in this test, in order.
    func playedFeedback() -> [String] { feedback(in: "played.txt") }

    /// What the app has announced after a tick in this test, in order.
    func spokenFeedback() -> [String] { feedback(in: "spoken.txt") }

    /// Each animation the app has started for a change in this test, in order.
    func movedFeedback() -> [String] { feedback(in: "moved.txt") }

    private func feedback(in name: String) -> [String] {
        (workspaceText(in: name) ?? "").split(separator: "\n").map(String.init)
    }

    /// A text file the app keeps beside the test's workspace, nil when there is none.
    func workspaceText(in name: String) -> String? {
        try? String(contentsOf: workspaceDirectory.appendingPathComponent(name), encoding: .utf8)
    }

    /// The names of the files in a folder beside the test's workspace, none when there is no folder.
    func workspaceFiles(in folder: String) -> Set<String> {
        let path = workspaceDirectory.appendingPathComponent(folder).path
        return Set((try? FileManager.default.contentsOfDirectory(atPath: path)) ?? [])
    }

    func wait(until isTrue: @escaping () -> Bool) {
        wait(for: [expectation(for: NSPredicate { _, _ in isTrue() }, evaluatedWith: nil)], timeout: 5)
    }

    /// Leave an item where the share extension leaves one, in the form it writes.
    func leaveSharedItem(_ json: String) throws {
        let folder = workspaceDirectory.appendingPathComponent("shared", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data(json.utf8).write(to: folder.appendingPathComponent("\(UUID().uuidString).json"))
    }

    /// Run one statement against the test's workspace file while the app is put away or not running.
    func alterWorkspace(_ sql: String) {
        var db: OpaquePointer?
        let path = workspaceDirectory.appendingPathComponent("pikos.sqlite").path
        XCTAssertEqual(sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE, nil), SQLITE_OK)
        defer { sqlite3_close(db) }
        sqlite3_busy_timeout(db, 5000)
        standInForTheAppsFunctions(on: db)
        XCTAssertEqual(sqlite3_exec(db, sql, nil, nil, nil), SQLITE_OK, String(cString: sqlite3_errmsg(db)))
    }

    /// A change from another device, as the open app meets it: the workspace differs when it comes
    /// back to the front and reads again.
    func alterWhileAway(_ sql: String) {
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: Self.timeout), "the app is put away")
        alterWorkspace(sql)
        app.activate()
        // `activate` returns while iOS is still growing the app's window to full size, when a tap is
        // lost even though what it aims at can already read as hittable.
        app.windows.firstMatch.settledFrame()
    }

    /// Nothing in the app adds a subtitle, so a page that has one got it from an older version, an import
    /// or another device.
    func giveSubtitle(_ subtitle: String, toPage title: String) {
        alterWhileAway("UPDATE pages SET subtitle = '\(subtitle)' WHERE title = '\(title)'")
    }

    func dismissTheFailure(file: StaticString = #filePath, line: UInt = #line) {
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.exists(within: Self.timeout), "the failure is said", file: file, line: line)
        alert.buttons["OK"].tap()
        XCTAssertTrue(alert.isGone(within: 5), file: file, line: line)
    }

    /// A photo in the page's body whose file never reached this device.
    func showMissingPhoto(inPage title: String) {
        let path = "assets/\(UUID().uuidString.lowercased()).png"
        alterWorkspace(
            """
            INSERT INTO page_chunks (page_id, chunk_id, ord, body)
            SELECT id, 'photo', 1024,
                '[{"type":"image","attrs":{"src":"\(path)","data-asset-path":"\(path)"}},{"type":"paragraph"}]'
            FROM pages WHERE title = '\(title)'
            """)
    }

    /// Copy the workspace into the folder Pikos keeps its own copies in, while the app isn't running.
    func copyWorkspace(to name: String) {
        let folder = workspaceDirectory.appendingPathComponent("backups", isDirectory: true)
        XCTAssertNoThrow(try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true))
        var db: OpaquePointer?
        let path = workspaceDirectory.appendingPathComponent("pikos.sqlite").path
        XCTAssertEqual(sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE, nil), SQLITE_OK)
        defer { sqlite3_close(db) }
        let sql = "VACUUM INTO '\(folder.appendingPathComponent(name).path)'"
        XCTAssertEqual(sqlite3_exec(db, sql, nil, nil, nil), SQLITE_OK, String(cString: sqlite3_errmsg(db)))
    }

    /// The workspace's triggers call functions only the app registers, and SQLite refuses a write
    /// whose trigger names one it doesn't know. With sync off, the one whose answer is stored is
    /// `pikos_writer`, which names who made the change.
    private func standInForTheAppsFunctions(on db: OpaquePointer?) {
        for name in ["pikos_writer", "pikos_now_ms", "pikos_hlc_next", "pikos_utc", "pikos_title_key", "pikos_chunk_text"] {
            let anyArguments: Int32 = -1
            sqlite3_create_function_v2(
                db, name, anyArguments, SQLITE_UTF8 | SQLITE_INNOCUOUS, nil,
                { context, _, _ in
                    sqlite3_result_text(context, "another-device", -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
                }, nil, nil, nil)
        }
    }

    /// Hold an element until its menu opens, as `press(forDuration:)` does, but without XCTest's wait
    /// for the app to go idle.
    ///
    /// While the menu of a row or block that can also be dragged is open, XCTest never hears that the
    /// app's animations are done, though nothing on screen moves and the app does no work: the menu
    /// keeps the lift ready to become a drag. A row with no drag doesn't do it. So every action taken
    /// while such a menu was up sat out XCTest's 60-second idle timeout first. These two go to the
    /// event synthesizer directly, which doesn't wait, and the caller waits on the element it expects.
    ///
    /// Unlike `press`, nothing is scrolled into view first: the element has to be on screen already,
    /// or the touch would land on whatever is at its point instead.
    func holdForMenu(
        _ element: XCUIElement, duration: TimeInterval = 1.0, file: StaticString = #filePath, line: UInt = #line
    ) {
        guard element.isHittable else {
            XCTFail("\(element) isn't on screen to be held", file: file, line: line)
            return
        }
        let frame = element.settledFrame()
        TouchPath(stops: [.init(point: CGPoint(x: frame.midX, y: frame.midY), hold: duration)]).perform()
    }

    /// The menu a hold opens fills the space under the row's left side, and a finger that slides into
    /// it picks a menu item instead of carrying the page. Stepping to the row's right end clears it.
    func besideTheMenu(of title: XCUIElement) -> TouchPath.Stop {
        .init(point: CGPoint(x: app.windows.firstMatch.frame.width * 0.85, y: title.frame.midY), hold: 0.3)
    }

    /// Tap an item in a menu that `holdForMenu` opened. False, having tapped nothing, if the item never
    /// appeared.
    @discardableResult
    func tapInMenu(_ item: XCUIElement, timeout: TimeInterval = PikosUITestCase.timeout) -> Bool {
        guard item.exists(within: timeout) else { return false }
        let frame = item.settledFrame()
        TouchPath(stops: [.init(point: CGPoint(x: frame.midX, y: frame.midY), hold: 0.05)]).perform()
        return true
    }

    /// Hold the app's icon on the home screen and tap one of the items it offers.
    func chooseQuickAction(_ name: String) {
        XCUIDevice.shared.press(.home)
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        // Until the home screen has settled, an icon on its first page can't be touched either.
        var found = appIcon(in: springboard, timeout: 3)
        if found == nil {
            springboard.swipeLeft()
            found = appIcon(in: springboard, timeout: Self.timeout)
        }
        guard let icon = found else {
            XCTFail("the app is on neither of the first two pages")
            return
        }
        holdForMenu(icon)

        XCTAssertTrue(tapInMenu(springboard.buttons[name].firstMatch), "the icon offers \(name)")
    }

    /// The app's icon on the page of the home screen in view. A widget another test left there goes by
    /// the app's name too, and says it is one only while its page is in view.
    private func appIcon(in springboard: XCUIApplication, timeout: TimeInterval) -> XCUIElement? {
        let named = springboard.icons.matching(identifier: "Pikos Dev")
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            let icon = named.allElementsBoundByIndex.first { $0.isHittable && $0.value as? String != "Widget" }
            if let icon { return icon }

            Thread.sleep(forTimeInterval: 0.2)
        } while Date() < deadline

        return nil
    }

    /// The strip holds one week and the arrows move it by one, so a day up to a week away is one press off at most.
    func showCalendarDay(_ offset: Int) {
        let date = Calendar.current.date(byAdding: .day, value: offset, to: Date()) ?? Date()
        let label = date.formatted(.dateTime.weekday(.wide).month(.wide).day()) + ", "
        let cell = app.otherElements["Week"].buttons
            .matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch
        let isInAnotherWeek = !cell.exists
        if isInAnotherWeek { app.buttons[offset < 0 ? "Previous" : "Next"].firstMatch.tap() }

        XCTAssertTrue(cell.exists(within: Self.timeout), "the week strip shows the day")
        cell.tap()
        wait(until: { cell.isSelected })
    }

    func storedDay(_ days: Int, after start: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        let day = Calendar.current.date(byAdding: .day, value: days, to: start) ?? start
        return formatter.string(from: day)
    }

    /// The calendar's menu hangs from a bar near the top, so its last items start out of sight.
    func scrollTheMenuToItsEnd() {
        let tags = app.buttons["Tags…"].firstMatch
        XCTAssertTrue(tags.exists(within: 5))
        let from = tags.settledFrame()
        TouchPath(stops: [
            .init(point: CGPoint(x: from.midX, y: from.midY), hold: 0),
            .init(point: CGPoint(x: from.midX, y: from.midY - 250), hold: 0.1),
        ]).perform()
    }

    /// Tap into the page's body to write there. The web view is on screen before its document has
    /// loaded, and a tap that lands before then starts no editing.
    func tapIntoBody(file: StaticString = #filePath, line: UInt = #line) {
        let body = app.webViews.firstMatch
        XCTAssertTrue(
            body.textViews.firstMatch.exists(within: Self.timeout), "the editor has loaded", file: file, line: line)
        body.tap()
    }

    /// The field or text view a vertical-axis `TextField` became, by its label.
    func textInput(_ label: String) -> XCUIElement {
        let view = app.textViews[label].firstMatch
        return view.exists(within: 2) ? view : app.textFields[label].firstMatch
    }

    /// Launch arguments for the largest accessibility text size.
    static let largestText = [
        "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL",
    ]

    /// An element's pixels averaged into one colour, each channel 0 to 255.
    func averageColor(of element: XCUIElement) throws -> (red: Int, green: Int, blue: Int) {
        try averageColor(in: XCTUnwrap(element.screenshot().image.cgImage))
    }

    /// The average colour `reach` pixels around `point`, a fraction of the screen, for what an element's frame can't
    /// say: it stays put while iOS moves a page's picture.
    func colorOnScreen(at point: CGVector, reaching reach: CGFloat = 4) throws -> (red: Int, green: Int, blue: Int) {
        let screen = try XCTUnwrap(XCUIScreen.main.screenshot().image.cgImage)
        let (width, height) = (CGFloat(screen.width), CGFloat(screen.height))
        let around = CGRect(
            x: width * point.dx - reach, y: height * point.dy - reach, width: reach * 2, height: reach * 2)
        return try averageColor(in: XCTUnwrap(screen.cropping(to: around)))
    }

    private func averageColor(in image: CGImage) throws -> (red: Int, green: Int, blue: Int) {
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = try XCTUnwrap(
            CGContext(
                data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: 1, height: 1))

        return (Int(pixel[0]), Int(pixel[1]), Int(pixel[2]))
    }

    func addFolder(_ name: String) {
        app.buttons["Switch view"].firstMatch.tap()
        let newFolder = app.buttons["New folder"].firstMatch
        XCTAssertTrue(newFolder.exists(within: Self.timeout))
        newFolder.tap()
        app.typeText("\(name)\n")
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.exists(within: Self.timeout))
    }

    func folderName(titled title: String) -> String? {
        pageColumn("(SELECT name FROM folders f WHERE f.id = pages.folder_id)", titled: title)
    }

    func openSettings() {
        let menu = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(menu.exists(within: Self.timeout), "the list is up")
        menu.tap()
        app.buttons["Settings"].firstMatch.tap()
    }

    func openYourData() {
        openSettings()
        let yourData = app.collectionViews.buttons["Your data"].firstMatch
        XCTAssertTrue(yourData.exists(within: Self.timeout), "Settings lists Your data")
        yourData.tap()
    }

    /// The sheet's contents load from another process, so its Close button comes after the sheet does.
    func closeShareSheet() {
        XCTAssertTrue(app.otherElements["ActivityListView"].firstMatch.exists(within: Self.timeout), "the share sheet opens")
        let close = app.buttons["Close"].firstMatch
        XCTAssertTrue(close.exists(within: Self.timeout), "and can be closed")
        close.tap()
    }

    /// Back the workspace up from Settings, and close Settings again.
    func backUpToFiles() {
        openYourData()
        let backUp = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Back up to Files'")).firstMatch
        XCTAssertTrue(backUp.exists(within: Self.timeout), "Your data is open")
        backUp.tap()
        let saysWhen = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label CONTAINS 'Last backup Today at'"), object: backUp)
        XCTAssertEqual(XCTWaiter().wait(for: [saysWhen], timeout: Self.timeout), .completed, "the backup is made")
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["Done"].firstMatch.tap()
    }

    /// Restore the newest backup whose name starts with `name` from Settings, as far as confirming it.
    /// One saved to Files is named for Pikos and the day.
    func restoreTheBackup(named name: String = "Pikos ") {
        openYourData()
        let backup = app.collectionViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
        XCTAssertTrue(backup.exists(within: Self.timeout), "the backup is offered")
        for _ in 0..<6 where !backup.isHittable { app.collectionViews.firstMatch.swipeUp() }
        backup.tap()
        let alert = app.alerts.firstMatch
        XCTAssertTrue(alert.exists(within: Self.timeout), "the restore asks first")
        let confirm = alert.buttons["Restore"]
        XCTAssertFalse(confirm.isEnabled, "nothing typed, nothing replaced")
        alert.textFields.firstMatch.tap()
        alert.textFields.firstMatch.typeText("restore")
        confirm.tap()
    }

    /// The app's own Documents, where backups go rather than the workspace directory a test hands
    /// the app.
    func appDocuments() throws -> URL {
        try appContainer().appendingPathComponent("Documents", isDirectory: true)
    }

    func appContainer() throws -> URL {
        let bundleId = try XCTUnwrap(app.value(forKey: "bundleID") as? String, "XCTest no longer names the app")
        return try container("Data/Application", identifier: bundleId)
    }

    func select(_ titles: [String]) {
        app.buttons["Select"].firstMatch.tap()
        for title in titles {
            app.staticTexts[title].firstMatch.tap()
        }
    }

    func openPage(_ title: String) {
        assertRowExists(title)
        app.collectionViews.staticTexts[title].firstMatch.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout))
    }

    func deleteFromTheInbox(_ title: String) {
        showView("Inbox")
        assertRowExists(title)
        row(titled: title).swipeLeft()
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.exists(within: 5))
        delete.tap()
    }
}

extension XCUIElement {
    /// Whether the element is on screen now, or comes within `timeout`.
    ///
    /// XCTest's `waitForExistence` first looks a second after it's called, even at an element already
    /// there. `scripts/source-audit.sh` refuses a call to it anywhere else in these tests.
    func exists(within timeout: TimeInterval) -> Bool {
        exists || waitForExistence(timeout: timeout)
    }

    /// Whether the element is off screen now, or goes within `timeout`. `waitForNonExistence` has the
    /// same late first look.
    func isGone(within timeout: TimeInterval) -> Bool {
        !exists || waitForNonExistence(timeout: timeout)
    }

    func waitForHittable(timeout: TimeInterval = PikosUITestCase.timeout) -> Bool {
        let hittable = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isHittable == true"), object: self)
        return XCTWaiter().wait(for: [hittable], timeout: timeout) == .completed
    }

    /// The element's frame once it has stopped moving, for a touch aimed at a point: an element
    /// exists from the first frame of the animation that brings it in.
    @discardableResult
    func settledFrame() -> CGRect {
        let deadline = Date().addingTimeInterval(5)
        var last = frame
        while Date() < deadline {
            Thread.sleep(forTimeInterval: 0.1)
            let current = frame
            if current == last { break }

            last = current
        }

        return last
    }
}
