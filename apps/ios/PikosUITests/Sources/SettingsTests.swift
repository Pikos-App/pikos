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

    // qa: IOS-229
    func testABugReportHoldsTheLastCrashAndIsShownBeforeItIsSent() throws {
        let crash = """
            [{"kind": "crash", "at": 0, "ranOn": "Pikos 1.0.0 (12) on iPhone OS 27.1, iPhone17,1",
              "reason": "signal 11", "frames": ["Pikos +4096"]}]
            """
        try Data(crash.utf8).write(to: workspaceDirectory.appendingPathComponent("breakdowns.json"))
        openSettings()
        let about = app.collectionViews.buttons["About"].firstMatch
        XCTAssertTrue(about.exists(within: Self.timeout), "Settings lists About")
        about.tap()
        let reportABug = app.buttons["Report a bug"].firstMatch
        XCTAssertTrue(reportABug.exists(within: Self.timeout), "About is open")

        reportABug.tap()

        let report = app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'What happened:'")).firstMatch
        XCTAssertTrue(report.exists(within: Self.timeout), "the report is on screen")
        for part in ["Crashed 2001-01-01", "Pikos 1.0.0 (12)", "signal 11", "Pikos +4096"] {
            XCTAssertTrue(report.label.contains(part), "\(part) is missing from: \(report.label)")
        }

        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways
        add(shot)

        app.buttons["Email report"].tap()
        let copyInstead = app.staticTexts.containing(
            NSPredicate(format: "label CONTAINS 'Couldn\\'t open an email app'")
        ).firstMatch
        XCTAssertTrue(copyInstead.exists(within: Self.timeout), "a phone with no mail app says to copy it")
        app.buttons["Copy report"].tap()
        XCTAssertTrue(app.buttons["Copied"].exists(within: Self.timeout))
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

    // qa: IOS-249:2
    func testAMarkdownExportWithoutAPhotoItsPageShowsSaysSoInSettings() {
        launch(with: ["Harbour walk today"])
        assertRowExists("Harbour walk")
        app.terminate()
        showMissingPhoto(inPage: "Harbour walk")
        app.launch()
        openYourData()
        let markdown = app.collectionViews.buttons
            .matching(NSPredicate(format: "label BEGINSWITH 'Markdown'")).firstMatch
        scroll(to: markdown)

        markdown.tap()
        closeShareSheet()

        wait(until: { markdown.isHittable && markdown.label.contains("1 image isn’t in the export") })
    }

    // qa: IOS-194
    func testConnectingToACalendarServerThatIsSlowToAnswerSaysItIsStillGoing() throws {
        let server = try CalendarServer(answering: .nothing)
        defer { server.stop() }
        fillInAnotherCalendar(at: server.address)

        app.buttons["Connect"].firstMatch.tap()

        let stillGoing = app.staticTexts["Still connecting to the server…"].firstMatch
        XCTAssertFalse(stillGoing.exists, "a quick answer needs no line")
        XCTAssertTrue(stillGoing.exists(within: 20), "a slow one says what is happening")
    }

    // qa: IOS-312
    func testAnAccountThatCantConnectKeepsItsFormAndWhatWasTyped() {
        fillInAnotherCalendar(at: "http://127.0.0.1:9")

        app.buttons["Connect"].firstMatch.tap()

        dismissTheFailure()
        XCTAssertTrue(app.navigationBars["Other calendar"].exists(within: 5), "the form is still there to fix")
        XCTAssertEqual(app.textFields.firstMatch.value as? String, "http://127.0.0.1:9", "with the address as typed")
        XCTAssertTrue(app.buttons["Connect"].isEnabled, "and ready to try again")
    }

    // qa: IOS-319
    func testACalendarJustTurnedOnStaysOnWhileItsEventsAreRead() throws {
        let server = try CalendarServer(answering: .calendarsOnly(["Home"]))
        defer { server.stop() }
        fillInAnotherCalendar(at: server.address)
        app.buttons["Connect"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Other calendar"].isGone(within: Self.timeout), "it connects")
        // iOS offers to save the password over the whole screen.
        app.terminate()
        app.launch()

        openCalendarAccounts()
        let home = app.switches["Home"].firstMatch
        XCTAssertTrue(home.exists(within: Self.timeout))
        XCTAssertTrue(app.staticTexts["Turn on a calendar to see its events in Pikos."].exists, "none is on yet")
        home.switches.firstMatch.tap()

        wait(until: { home.value as? String == "1" })
        XCTAssertFalse(app.buttons["Sync now"].firstMatch.isEnabled, "while its first sync is still going")
    }

    // qa: IOS-313
    func testSettingsSaysWhichAccountOrSyncNeedsAttention() {
        connectAnAccount(needingReconnect: true)
        app.terminate()
        app.launchEnvironment["PIKOS_SYNC_STOPPED"] = "storage"
        app.launch()

        openSettings()

        XCTAssertTrue(app.buttons["Calendar accounts, Reconnect"].exists(within: Self.timeout), "not that one is syncing")
        XCTAssertTrue(app.buttons["iCloud, Not syncing"].exists)
    }

    // qa: IOS-314
    func testCalendarAccountsThatCantBeReadSaySoAndTryAgain() {
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.exists(within: Self.timeout))
        alterWorkspace("ALTER TABLE sync_account RENAME TO sync_account_away")

        openCalendarAccounts()
        dismissTheFailure()
        XCTAssertTrue(app.staticTexts["Couldn’t load your calendar accounts"].exists(within: 5))
        XCTAssertFalse(app.staticTexts["No calendars connected."].exists, "nobody is told theirs are gone")

        alterWorkspace("ALTER TABLE sync_account_away RENAME TO sync_account")
        connectAnAccount(needingReconnect: false)
        app.buttons["Try again"].firstMatch.tap()
        XCTAssertTrue(app.switches["Meetings"].exists(within: 5), "the account is back once it can be read")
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
        connectAnAccount(needingReconnect: false)
        app.terminate()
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
        backUpToFiles()
        quickAdd("Made after the backup")
        XCTAssertNotNil(pageId(titled: "Made after the backup"), "the page is in the workspace")

        restoreTheBackup()

        XCTAssertTrue(
            app.buttons["Switch view"].firstMatch.exists(within: Self.timeout),
            "Settings closes once the backup is back")
        let gone = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in self.pageId(titled: "Made after the backup") == nil }, object: nil)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: Self.timeout), .completed, "the backup replaced the workspace")
        let folders = try FileManager.default.contentsOfDirectory(atPath: backups.path)
        XCTAssertEqual(folders.count, 2, "what was there before the restore is a backup of its own: \(folders)")
    }

    func testARestoreThatCannotCopyItsPhotosLeavesTheWorkspaceAsItWas() throws {
        launch(with: ["Trip notes today"])
        let backups = try appDocuments().appendingPathComponent("Backups", isDirectory: true)
        try? FileManager.default.removeItem(at: backups)
        backUpToFiles()
        quickAdd("Made after the backup")
        let backup = try XCTUnwrap(FileManager.default.contentsOfDirectory(at: backups, includingPropertiesForKeys: nil).first)
        let assets = backup.appendingPathComponent("assets", isDirectory: true)
        try FileManager.default.createDirectory(at: assets, withIntermediateDirectories: true)
        let unreadable = assets.appendingPathComponent("\(UUID().uuidString.lowercased()).png")
        try Data(count: 1).write(to: unreadable)
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: unreadable.path)
        // Left there, it stops Xcode copying the simulator for a run on two.
        addTeardownBlock { try FileManager.default.removeItem(at: unreadable) }

        restoreTheBackup()

        XCTAssertTrue(app.alerts.buttons["OK"].exists(within: Self.timeout), "the failure is said")
        app.alerts.buttons["OK"].tap()
        XCTAssertTrue(app.alerts.firstMatch.isGone(within: 5))
        XCTAssertTrue(app.navigationBars["Your data"].isHittable, "Settings stays open where it was")
        XCTAssertNotNil(pageId(titled: "Made after the backup"), "nothing was replaced")
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["Done"].firstMatch.tap()
        assertRowExists("Trip notes")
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

    // qa: CLOUD-151:4, CLOUD-152:3
    func testDeleteAndRestoreWaitForUnsentChangesAndOnlyWarnWhenSyncIsStuck() throws {
        try? FileManager.default.removeItem(at: appDocuments().appendingPathComponent("Backups"))
        backUpToFiles()

        relaunch(unsent: "sending 1284")
        openYourData()
        let backup = app.collectionViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Pikos '")).firstMatch
        scroll(to: backup)
        XCTAssertFalse(backup.isEnabled, "a restore waits")
        let deleteAll = app.collectionViews.buttons["Delete all data"].firstMatch
        scroll(to: deleteAll)
        XCTAssertFalse(deleteAll.isEnabled, "a delete waits")
        let why = app.staticTexts.matching(
            NSPredicate(format: "label CONTAINS 'Sending 1,284 changes to iCloud. You can delete once'")
        ).firstMatch
        scroll(to: why)

        relaunch(unsent: "stuck 1284")
        openYourData()
        scroll(to: deleteAll)
        deleteAll.tap()
        let warning = app.alerts.staticTexts.matching(
            NSPredicate(format: "label CONTAINS %@", "1,284 changes haven’t reached iCloud yet. Delete now")
        ).firstMatch
        XCTAssertTrue(warning.exists(within: Self.timeout), "the confirm says what would be lost")
        app.alerts.buttons["Cancel"].tap()

        relaunch(unsent: nil)
        openYourData()
        scroll(to: backup)
        XCTAssertTrue(backup.isEnabled, "a restore is open again")
        scroll(to: deleteAll)
        XCTAssertTrue(deleteAll.isEnabled, "a delete is open again")
    }

    /// Everything the form asks for, up to Connect.
    private func fillInAnotherCalendar(at server: String) {
        openCalendarAccounts()
        app.buttons["Add calendar account"].firstMatch.tap()
        app.staticTexts["Other calendar"].firstMatch.tap()
        let address = app.textFields.firstMatch
        XCTAssertTrue(address.exists(within: Self.timeout), "the account sheet is open")
        address.tap()
        address.typeText(server)
        app.textFields["Username"].firstMatch.tap()
        app.textFields["Username"].firstMatch.typeText("ada")
        app.secureTextFields["App password"].firstMatch.tap()
        app.secureTextFields["App password"].firstMatch.typeText("secret")
    }

    /// An account called Work with its Meetings calendar on, for the app to find when it next reads them.
    private func connectAnAccount(needingReconnect: Bool) {
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.exists(within: Self.timeout))
        alterWorkspace(
            """
            INSERT INTO sync_account (id, provider, display_name, auth_kind, reconnect_needed, created_at, updated_at)
            VALUES ('account', 'caldav', 'Work', 'basic', \(needingReconnect ? 1 : 0), '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
            INSERT INTO sync_calendar (id, account_id, calendar_id, display_name, enabled, created_at, updated_at)
            VALUES ('meetings', 'account', 'work', 'Meetings', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
            """)
    }

    private func relaunch(unsent: String?) {
        app.terminate()
        app.launchEnvironment["PIKOS_UNSENT"] = unsent
        app.launch()
    }

    private func scroll(to element: XCUIElement) {
        XCTAssertTrue(app.collectionViews.firstMatch.exists(within: Self.timeout), "Your data is open")
        for _ in 0..<6 where !(element.exists && element.isHittable) { app.collectionViews.firstMatch.swipeUp() }
        XCTAssertTrue(element.exists, "\(element) is on the page")
    }

    /// From the menu drawer, where Settings lives.
    private func openCalendarAccounts() {
        openSettings()
        let calendars = app.collectionViews.buttons
            .matching(NSPredicate(format: "label BEGINSWITH 'Calendar accounts'")).firstMatch
        XCTAssertTrue(app.collectionViews.firstMatch.exists(within: Self.timeout), "Settings is open")
        for _ in 0..<6 where !calendars.isHittable { app.collectionViews.firstMatch.swipeUp() }
        calendars.tap()
    }

    private func todaysBackupName() -> String {
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        day.dateFormat = "'Pikos 'yyyy-MM-dd"

        return day.string(from: Date())
    }
}
