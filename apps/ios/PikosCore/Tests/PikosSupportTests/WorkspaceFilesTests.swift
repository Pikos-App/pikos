import Foundation
import XCTest

@testable import PikosSupport

final class WorkspaceFilesTests: XCTestCase {
    private var root: URL!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent("workspace-files-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    func testSizeCountsTheDatabaseItsSidecarsAndEveryImage() throws {
        let database = root.appendingPathComponent("pikos.sqlite")
        try Data(count: 100).write(to: database)
        try Data(count: 20).write(to: root.appendingPathComponent("pikos.sqlite-wal"))
        try Data(count: 5).write(to: root.appendingPathComponent("pikos.sqlite-shm"))

        let assets = root.appendingPathComponent("assets", isDirectory: true)
        let nested = assets.appendingPathComponent("2026", isDirectory: true)
        try FileManager.default.createDirectory(at: nested, withIntermediateDirectories: true)
        try Data(count: 7).write(to: assets.appendingPathComponent("a.jpg"))
        try Data(count: 3).write(to: nested.appendingPathComponent("b.png"))

        XCTAssertEqual(WorkspaceFiles.size(database: database, assets: assets), 135)
    }

    func testSizeIsZeroForAWorkspaceThatDoesNotExistYet() {
        let database = root.appendingPathComponent("missing.sqlite")
        XCTAssertEqual(WorkspaceFiles.size(database: database, assets: nil), 0)
    }

    func testBackupNameIsReadableAndSortable() {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        let date = utc.date(from: DateComponents(year: 2026, month: 9, day: 14, hour: 22, minute: 4))!
        XCTAssertEqual(WorkspaceFiles.backupName(at: date, calendar: utc), "Pikos 2026-09-14 22-04")
    }

    func testLatestBackupIsTheNewestFolderAndIgnoresLooseFiles() throws {
        let backups = root.appendingPathComponent("Backups", isDirectory: true)
        let older = backups.appendingPathComponent("Pikos 2026-09-01 09-00", isDirectory: true)
        let newer = backups.appendingPathComponent("Pikos 2026-09-14 22-04", isDirectory: true)
        try FileManager.default.createDirectory(at: older, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: newer, withIntermediateDirectories: true)
        try Data(count: 1).write(to: backups.appendingPathComponent("stray.txt"))

        let earlier = Date(timeIntervalSince1970: 1_000_000)
        try FileManager.default.setAttributes([.creationDate: earlier], ofItemAtPath: older.path)
        let later = Date(timeIntervalSince1970: 2_000_000)
        try FileManager.default.setAttributes([.creationDate: later], ofItemAtPath: newer.path)

        XCTAssertEqual(WorkspaceFiles.latestBackup(in: backups), later)
    }

    func testLatestBackupIsNilWhenNothingHasBeenWritten() {
        XCTAssertNil(WorkspaceFiles.latestBackup(in: root.appendingPathComponent("nowhere")))
    }

    func testRestorableBackupsAreNewestFirstAndSkipFoldersWithNoDatabase() throws {
        let backups = root.appendingPathComponent("Backups", isDirectory: true)
        let older = try backupFolder("Pikos 2026-09-01 09-00", in: backups, created: 1_000_000)
        let newer = try backupFolder("Pikos 2026-09-14 22-04", in: backups, created: 2_000_000)
        let images = older.appendingPathComponent(WorkspaceFiles.backupAssetsName, isDirectory: true)
        try FileManager.default.createDirectory(at: images, withIntermediateDirectories: true)
        try Data(count: 1).write(to: images.appendingPathComponent("a.jpg"))
        try FileManager.default.createDirectory(
            at: backups.appendingPathComponent("Holiday photos", isDirectory: true),
            withIntermediateDirectories: true)

        let found = WorkspaceFiles.backups(in: backups)

        XCTAssertEqual(found.map(\.name), [newer.lastPathComponent, older.lastPathComponent])
        XCTAssertNil(found[0].assets)
        XCTAssertEqual(found[1].assets?.lastPathComponent, WorkspaceFiles.backupAssetsName)
    }

    func testASecondBackupInTheSameMinuteGetsAFolderOfItsOwn() throws {
        let date = Date(timeIntervalSince1970: 1_000_000)
        let first = WorkspaceFiles.newBackupFolder(in: root, at: date)
        try FileManager.default.createDirectory(at: first, withIntermediateDirectories: true)

        let second = WorkspaceFiles.newBackupFolder(in: root, at: date)

        XCTAssertEqual(second.lastPathComponent, "\(first.lastPathComponent) (2)")
    }

    func testRestoringImagesReplacesThoseOfTheSameNameAndKeepsTheRest() throws {
        let backup = root.appendingPathComponent("backup-assets", isDirectory: true)
        let assets = root.appendingPathComponent("assets", isDirectory: true)
        try FileManager.default.createDirectory(at: backup, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: assets, withIntermediateDirectories: true)
        try Data(count: 3).write(to: backup.appendingPathComponent("shared.jpg"))
        try Data(count: 1).write(to: assets.appendingPathComponent("shared.jpg"))
        try Data(count: 2).write(to: assets.appendingPathComponent("newer.jpg"))

        try WorkspaceFiles.restoreAssets(from: backup, into: assets)

        let restored = try Data(contentsOf: assets.appendingPathComponent("shared.jpg"))
        XCTAssertEqual(restored.count, 3)
        XCTAssertTrue(
            FileManager.default.fileExists(atPath: assets.appendingPathComponent("newer.jpg").path))
    }

    func testAnImageThatCannotBeCopiedBackLeavesTheOneThere() throws {
        let backup = root.appendingPathComponent("backup-assets", isDirectory: true)
        let assets = root.appendingPathComponent("assets", isDirectory: true)
        for directory in [backup, assets] {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        }
        let unreadable = backup.appendingPathComponent("shared.jpg")
        try Data(count: 3).write(to: unreadable)
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: unreadable.path)
        try Data(count: 1).write(to: assets.appendingPathComponent("shared.jpg"))

        XCTAssertThrowsError(try WorkspaceFiles.restoreAssets(from: backup, into: assets))

        XCTAssertEqual(try Data(contentsOf: assets.appendingPathComponent("shared.jpg")).count, 1)
    }

    private func backupFolder(_ name: String, in directory: URL, created: TimeInterval) throws -> URL {
        let folder = directory.appendingPathComponent(name, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data(count: 1).write(to: folder.appendingPathComponent(WorkspaceFiles.backupDatabaseName))
        try FileManager.default.setAttributes(
            [.creationDate: Date(timeIntervalSince1970: created)], ofItemAtPath: folder.path)
        return folder
    }

    func testHasContentsSeesThroughAnEmptyDirectory() throws {
        let empty = root.appendingPathComponent("empty", isDirectory: true)
        try FileManager.default.createDirectory(at: empty, withIntermediateDirectories: true)
        XCTAssertFalse(WorkspaceFiles.hasContents(empty))
        try Data(count: 1).write(to: empty.appendingPathComponent("one"))
        XCTAssertTrue(WorkspaceFiles.hasContents(empty))
    }
}
