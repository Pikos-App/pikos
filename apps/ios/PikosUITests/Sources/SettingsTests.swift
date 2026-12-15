import Network
import XCTest

final class SettingsTests: PikosUITestCase {
    // qa: CLOUD-124:2
    func testABuildWithoutAContainerShowsNoICloudSection() {
        openSettings()
        let form = app.collectionViews.firstMatch
        XCTAssertTrue(form.exists(within: Self.timeout), "Settings is open")
        let calendars = app.staticTexts["Calendar accounts"]
        let yourData = app.staticTexts["Your data"]
        for _ in 0..<6 where !(calendars.exists && yourData.exists) { form.swipeUp() }

        XCTAssertTrue(calendars.exists && yourData.exists, "the sections either side of iCloud's are on screen")
        XCTAssertFalse(app.switches["Sync with iCloud"].exists)
    }

    // qa: IOS-48
    func testBackingUpToFilesSaysWhenAndLeavesTodaysFolderInTheAppsDocuments() throws {
        let backups = try appDocuments().appendingPathComponent("Backups", isDirectory: true)
        try? FileManager.default.removeItem(at: backups)
        openSettings()
        let form = app.collectionViews.firstMatch
        XCTAssertTrue(form.exists(within: Self.timeout), "Settings is open")
        let yourData = app.collectionViews.buttons["Your data"].firstMatch
        XCTAssertTrue(yourData.exists(within: Self.timeout), "Settings lists Your data")
        yourData.tap()
        let backUp = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Back up to Files'")).firstMatch
        XCTAssertTrue(backUp.exists(within: Self.timeout), "Your data is open")
        for _ in 0..<6 where !backUp.isHittable { form.swipeUp() }
        XCTAssertTrue(backUp.label.contains("Never backed up"), backUp.label)

        backUp.tap()

        let saysWhen = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label CONTAINS 'Last backup Today at'"), object: backUp)
        XCTAssertEqual(XCTWaiter().wait(for: [saysWhen], timeout: Self.timeout), .completed, "the row says when")
        let folders = try FileManager.default.contentsOfDirectory(atPath: backups.path)
        let today = try XCTUnwrap(folders.first { $0.hasPrefix(todaysBackupName()) }, "a folder named for today")
        let database = backups.appendingPathComponent(today).appendingPathComponent("pikos.sqlite")
        XCTAssertTrue(FileManager.default.fileExists(atPath: database.path), "holding the workspace")
    }

    // qa: IOS-59
    func testABackupIsInTheFilesAppUnderPikosAndBackups() throws {
        try? FileManager.default.removeItem(at: try appDocuments().appendingPathComponent("Backups"))
        openYourData()
        let backUp = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Back up to Files'")).firstMatch
        XCTAssertTrue(backUp.exists(within: Self.timeout), "Your data is open")
        backUp.tap()
        wait(until: { backUp.label.contains("Last backup Today at") })

        let files = XCUIApplication(bundleIdentifier: "com.apple.DocumentsApp")
        files.launch()
        defer { files.terminate() }
        let browse = files.tabBars.buttons["Browse"].firstMatch
        XCTAssertTrue(browse.exists(within: Self.timeout), "Files is open")
        browse.tap()
        // Files opens at the folder it last showed, and a second tap on its tab goes back to the top.
        let onThisPhone = files.cells["DOC.sidebar.item.On My iPhone"].firstMatch
        if !onThisPhone.exists(within: 2) { browse.tap() }
        XCTAssertTrue(onThisPhone.exists(within: Self.timeout), "Files lists its locations")
        onThisPhone.tap()

        for folder in ["Pikos Dev", "Backups"] {
            let cell = files.cells.matching(NSPredicate(format: "label BEGINSWITH %@", folder)).firstMatch
            XCTAssertTrue(cell.exists(within: Self.timeout), "Files shows \(folder)")
            cell.tap()
        }
        let backup = files.cells.matching(NSPredicate(format: "label BEGINSWITH %@", todaysBackupName())).firstMatch
        XCTAssertTrue(backup.exists(within: Self.timeout), "the folder is named for today")
    }

    // qa: IOS-193
    func testAnExportsFileIsGoneOnceTheShareSheetCloses() throws {
        let exports = try appContainer().appendingPathComponent("tmp/pikos-export", isDirectory: true)
        try? FileManager.default.removeItem(at: exports)
        openYourData()
        let markdown = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Markdown'")).firstMatch
        XCTAssertTrue(markdown.exists(within: Self.timeout), "Your data is open")
        for _ in 0..<6 where !markdown.isHittable { app.collectionViews.firstMatch.swipeUp() }

        markdown.tap()
        let shareSheet = app.otherElements["ActivityListView"].firstMatch
        XCTAssertTrue(shareSheet.exists(within: Self.timeout), "the system share sheet opens")
        XCTAssertTrue(FileManager.default.fileExists(atPath: exports.path), "holding the exported file")
        app.buttons["Close"].firstMatch.tap()

        let removed = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in !FileManager.default.fileExists(atPath: exports.path) }, object: nil)
        XCTAssertEqual(XCTWaiter().wait(for: [removed], timeout: 10), .completed, "nothing of the export stays behind")
    }

    // qa: IOS-194
    func testConnectingToACalendarServerThatIsSlowToAnswerSaysItIsStillGoing() throws {
        let server = try silentServer()
        defer { server.cancel() }
        let port = try XCTUnwrap(server.port)
        openCalendarAccounts()
        app.buttons["Add calendar account"].firstMatch.tap()
        app.staticTexts["Other calendar"].firstMatch.tap()
        let address = app.textFields.firstMatch
        XCTAssertTrue(address.exists(within: Self.timeout), "the account sheet is open")
        address.tap()
        address.typeText("http://127.0.0.1:\(port)")
        app.textFields["Username"].firstMatch.tap()
        app.textFields["Username"].firstMatch.typeText("ada")
        app.secureTextFields["App password"].firstMatch.tap()
        app.secureTextFields["App password"].firstMatch.typeText("secret")

        app.buttons["Connect"].firstMatch.tap()

        let stillGoing = app.staticTexts["Still connecting to the server…"].firstMatch
        XCTAssertFalse(stillGoing.exists, "a quick answer needs no line")
        XCTAssertTrue(stillGoing.exists(within: 20), "a slow one says what is happening")
    }

    // qa: IOS-226
    func testAddingAnICloudAccountAsksOnlyForTheAppleAccountEmailAndAnAppPassword() {
        openCalendarAccounts()
        app.buttons["Add calendar account"].firstMatch.tap()
        app.staticTexts["iCloud"].firstMatch.tap()

        let email = app.textFields["Apple Account email"].firstMatch
        XCTAssertTrue(email.exists(within: Self.timeout), "the iCloud form is open")
        XCTAssertFalse(app.textFields["https://caldav.example.com"].exists, "iCloud's server is already known")
        XCTAssertTrue(app.links["account.apple.com"].exists, "it links to where an app password is made")
        XCTAssertFalse(app.buttons["Connect"].isEnabled, "nothing typed yet")

        email.typeText("ada@icloud.com")
        app.secureTextFields["App password"].firstMatch.tap()
        app.secureTextFields["App password"].firstMatch.typeText("secret")
        XCTAssertTrue(app.buttons["Connect"].isEnabled, "the email and an app password are enough")
    }

    // qa: IOS-202
    func testTurningACalendarOffAndDisconnectingItsAccountAskFirst() {
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.exists(within: Self.timeout))
        app.terminate()
        alterWorkspace(
            """
            INSERT INTO sync_account (id, provider, display_name, auth_kind, created_at, updated_at)
            VALUES ('account', 'caldav', 'Work', 'basic', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
            INSERT INTO sync_calendar (id, account_id, calendar_id, display_name, enabled, created_at, updated_at)
            VALUES ('meetings', 'account', 'work', 'Meetings', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
            """)
        app.launch()
        openCalendarAccounts()
        let meetings = app.switches["Meetings"].firstMatch
        XCTAssertTrue(meetings.exists(within: Self.timeout), "the account's calendar is listed")
        wait(until: { meetings.isEnabled })

        meetings.switches.firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Turn Meetings off?"].exists(within: 5), "turning off asks first")
        app.alerts.buttons["Cancel"].firstMatch.tap()
        XCTAssertTrue(app.alerts.firstMatch.isGone(within: 5))
        XCTAssertEqual(meetings.value as? String, "1", "Cancel leaves the calendar on")

        // The row's far corner, away from the menu's words.
        app.cells.containing(.button, identifier: "More…").firstMatch
            .coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.15)).tap()
        let disconnect = app.buttons["Disconnect"].firstMatch
        XCTAssertTrue(disconnect.exists(within: 5), "the account's menu opens")
        disconnect.tap()
        XCTAssertTrue(app.staticTexts["Disconnect Work?"].exists(within: 5), "disconnecting asks first")
        app.alerts.buttons["Cancel"].firstMatch.tap()
        XCTAssertTrue(app.alerts.firstMatch.isGone(within: 5))
        XCTAssertTrue(meetings.exists, "Cancel leaves the account connected")

        meetings.switches.firstMatch.tap()
        let turnOff = app.alerts.buttons["Turn off"].firstMatch
        XCTAssertTrue(turnOff.exists(within: 5))
        turnOff.tap()
        wait(until: { meetings.value as? String == "0" })
    }

    // qa: IOS-104:2
    func testRestoringABackupPutsItsPagesBackAndKeepsWhatWasThereAsABackup() throws {
        let backups = try appDocuments().appendingPathComponent("Backups", isDirectory: true)
        try? FileManager.default.removeItem(at: backups)
        openYourData()
        let backUp = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Back up to Files'")).firstMatch
        XCTAssertTrue(backUp.exists(within: Self.timeout), "Your data is open")
        backUp.tap()
        let saysWhen = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "label CONTAINS 'Last backup Today at'"), object: backUp)
        XCTAssertEqual(XCTWaiter().wait(for: [saysWhen], timeout: Self.timeout), .completed, "the backup is made")
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["Done"].firstMatch.tap()
        quickAdd("Made after the backup")
        XCTAssertNotNil(pageId(titled: "Made after the backup"), "the page is in the workspace")

        openYourData()
        let backup = app.collectionViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Pikos '")).firstMatch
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

        XCTAssertTrue(
            app.buttons["Switch view"].firstMatch.exists(within: Self.timeout),
            "Settings closes once the backup is back")
        let gone = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in self.pageId(titled: "Made after the backup") == nil }, object: nil)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: Self.timeout), .completed, "the backup replaced the workspace")
        let folders = try FileManager.default.contentsOfDirectory(atPath: backups.path)
        XCTAssertEqual(folders.count, 2, "what was there before the restore is a backup of its own: \(folders)")
    }

    // qa: IOS-99
    func testDeleteAllDataWaitsForTheTypedWord() {
        openSettings()
        let yourData = app.collectionViews.buttons["Your data"].firstMatch
        XCTAssertTrue(yourData.exists(within: Self.timeout), "Settings is open")
        yourData.tap()
        let deleteAll = app.collectionViews.buttons["Delete all data"].firstMatch
        XCTAssertTrue(deleteAll.exists(within: Self.timeout), "Your data is open")
        for _ in 0..<6 where !deleteAll.isHittable { app.collectionViews.firstMatch.swipeUp() }

        deleteAll.tap()

        let alert = app.alerts["Delete everything on this device?"]
        XCTAssertTrue(alert.exists(within: Self.timeout), "the guard asks")
        let confirm = alert.buttons["Delete all data"]
        XCTAssertFalse(confirm.isEnabled, "nothing typed, nothing deleted")
        let word = alert.textFields.firstMatch
        word.tap()
        word.typeText("Delete ")
        XCTAssertTrue(confirm.isEnabled, "the word, in any case and with a trailing space")
        alert.buttons["Cancel"].tap()
        XCTAssertTrue(deleteAll.exists(within: Self.timeout), "cancel keeps everything")
    }

    /// From the menu drawer, where Settings lives.
    private func openSettings() {
        let menu = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(menu.exists(within: Self.timeout), "the list is up")
        menu.tap()
        app.buttons["Settings"].firstMatch.tap()
    }

    private func openCalendarAccounts() {
        openSettings()
        let calendars = app.collectionViews.buttons
            .matching(NSPredicate(format: "label BEGINSWITH 'Calendar accounts'")).firstMatch
        XCTAssertTrue(app.collectionViews.firstMatch.exists(within: Self.timeout), "Settings is open")
        for _ in 0..<6 where !calendars.isHittable { app.collectionViews.firstMatch.swipeUp() }
        calendars.tap()
    }

    private func openYourData() {
        openSettings()
        let yourData = app.collectionViews.buttons["Your data"].firstMatch
        XCTAssertTrue(yourData.exists(within: Self.timeout), "Settings lists Your data")
        yourData.tap()
    }

    /// Takes a connection and never answers it.
    private func silentServer() throws -> NWListener {
        let listener = try NWListener(using: .tcp, on: .any)
        let isReady = expectation(description: "the server is listening")
        listener.stateUpdateHandler = { if case .ready = $0 { isReady.fulfill() } }
        listener.newConnectionHandler = { $0.start(queue: .global()) }
        listener.start(queue: .global())
        wait(for: [isReady], timeout: 10)
        return listener
    }

    private func todaysBackupName() -> String {
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        day.dateFormat = "'Pikos 'yyyy-MM-dd"

        return day.string(from: Date())
    }

    /// The app's own Documents, where backups go rather than the workspace directory a test hands
    /// the app.
    private func appDocuments() throws -> URL {
        try appContainer().appendingPathComponent("Documents", isDirectory: true)
    }

    private func appContainer() throws -> URL {
        let bundleId = try XCTUnwrap(app.value(forKey: "bundleID") as? String, "XCTest no longer names the app")
        return try container("Data/Application", identifier: bundleId)
    }
}
