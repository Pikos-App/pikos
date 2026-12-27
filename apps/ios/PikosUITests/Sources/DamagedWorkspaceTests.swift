import XCTest

/// A workspace damaged after Pikos had made a copy of it.
final class DamagedWorkspaceTests: PikosUITestCase {
    // qa: IOS-228
    func testADamagedWorkspaceIsBackToTheCopyPikosMadeInTwoTaps() throws {
        launch(with: ["Trip notes today"])
        try? FileManager.default.removeItem(at: try appDocuments().appendingPathComponent("Backups"))
        assertRowExists("Trip notes")
        kill()
        copyWorkspace(to: "pre-migration-20260101T000000000Z-v1-to-v2.sqlite")
        try damageTheWorkspace()
        app.launch()
        XCTAssertTrue(app.staticTexts["Pikos couldn't open its workspace"].exists(within: Self.timeout))
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways
        add(shot)

        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Before an update'")).firstMatch.tap()
        app.alerts.buttons["Restore"].tap()

        assertRowExists("Trip notes")
        quickAdd("Made after the restore")
        assertRowExists("Made after the restore", "the restored workspace takes writes")
    }

    func testPikossOwnCopyIsOfferedInYourData() {
        launch(with: ["Trip notes today"])
        assertRowExists("Trip notes")
        kill()
        copyWorkspace(to: "pre-migration-20260101T000000000Z-v1-to-v2.sqlite")
        app.launch()
        quickAdd("Made after the copy")
        XCTAssertNotNil(pageId(titled: "Made after the copy"))

        restoreTheBackup(named: "Before an update")

        wait(until: { self.pageId(titled: "Made after the copy") == nil })
        assertRowExists("Trip notes")
    }

    private func damageTheWorkspace() throws {
        let file = workspaceDirectory.appendingPathComponent("pikos.sqlite")
        for suffix in ["-wal", "-shm"] {
            try? FileManager.default.removeItem(atPath: file.path + suffix)
        }
        try Data(repeating: 0x41, count: 8192).write(to: file)
    }
}
