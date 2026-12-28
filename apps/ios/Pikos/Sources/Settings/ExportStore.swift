import Foundation
import Observation
import PikosCore
import PikosSupport
import os

/// Produces a file for the share sheet.
///
/// Its own store because its failures differ in kind from the page list's: a full disk or a
/// very large workspace, plus a file to clean up whether or not it was shared. Files live in
/// the temporary directory, which iOS empties itself when space is short.
@MainActor
@Observable
public final class ExportStore {
    /// What can be produced, and what each one is for.
    public enum Format: String, CaseIterable, Identifiable {
        case markdown
        case csv
        case ics
        case backup

        public var id: String { rawValue }

        public var title: String {
            switch self {
            case .markdown: return String(localized: "Markdown")
            case .csv: return String(localized: "CSV")
            case .ics: return String(localized: "Calendar (.ics)")
            case .backup: return String(localized: "Database backup")
            }
        }

        public var detail: String {
            switch self {
            case .markdown:
                return String(localized: "Markdown files with YAML frontmatter. Obsidian-compatible.")
            case .csv:
                return String(localized: "Spreadsheet of all pages with metadata. Re-importable.")
            case .ics:
                return String(localized: "Scheduled pages as an .ics file. Opens in any calendar app.")
            case .backup:
                return String(localized: "The whole workspace as one file, trash included.")
            }
        }
    }

    public private(set) var isExporting: Format?
    public var errorMessage: String?

    /// What the last Markdown export is missing, in words.
    public var shortfall: String?

    /// The file waiting to be shared, if any.
    public var ready: Ready?

    public struct Ready: Identifiable {
        public let id = UUID()
        public let url: URL
        public let format: Format
    }

    private var sharedPageFolder: URL?
    private let workspace: @MainActor () -> Workspace?
    private static let log = Logger(subsystem: "app.pikos", category: "export")

    public init(workspace: @escaping @MainActor () -> Workspace?) {
        self.workspace = workspace
    }

    /// Bytes on disk: the database, its sidecars and the images. Nil until `refreshDataFacts()`
    /// has run, or if the container cannot be reached.
    public private(set) var workspaceSize: Int64?

    /// When the newest backup in the Files app was taken.
    public private(set) var lastBackup: Date?

    public private(set) var isBackingUp = false

    /// What Restore offers, newest first: the backups in Files, and the copies Pikos made itself.
    public private(set) var backups: [WorkspaceFiles.Backup] = []

    /// Cheap, so the settings screen calls it on every appearance.
    public func refreshDataFacts() {
        do {
            let database = try WorkspaceLocation.databaseURL()
            var assets: URL?
            do {
                assets = try WorkspaceLocation.assetsURL()
            } catch {
                Self.log.error("the images folder is unreachable, so the size leaves it out: \(FailureText.kind(error), privacy: .public)")
            }
            workspaceSize = WorkspaceFiles.size(database: database, assets: assets)
        } catch {
            Self.log.error("measuring the workspace failed: \(FailureText.kind(error), privacy: .public)")
        }
        do {
            let directory = try Self.backupsDirectory()
            lastBackup = WorkspaceFiles.latestBackup(in: directory)
            backups = WorkspaceFiles.backups(in: directory)
        } catch {
            Self.log.error("finding the last backup failed: \(FailureText.kind(error), privacy: .public)")
        }
        do {
            backups = (backups + (try Self.ownBackups())).sorted { $0.created > $1.created }
        } catch {
            Self.log.error("listing the backups Pikos made failed: \(FailureText.kind(error), privacy: .public)")
        }
    }

    /// The copies Pikos made before something rewrote the workspace. What a restore replaced is left
    /// out: Files already holds it, with its images.
    private static func ownBackups() throws -> [WorkspaceFiles.Backup] {
        try listSnapshots(workspacePath: WorkspaceLocation.databaseURL().path).compactMap { snapshot in
            let name: String
            switch snapshot.kind {
            case .beforeUpdate: name = String(localized: "Before an update")
            case .beforeImport: name = String(localized: "Before an import")
            case .beforeRestore: return nil
            }

            return WorkspaceFiles.Backup(
                name: name, database: URL(fileURLWithPath: snapshot.path), assets: nil,
                created: Date(timeIntervalSince1970: Double(snapshot.createdAtMs) / 1000))
        }
    }

    /// Copies the workspace into Files: a folder per backup under `Documents/Backups`, holding a
    /// `VACUUM INTO` snapshot and the images beside it. `Documents` is the one directory Files can
    /// show, and the live database stays out of it because a SQLite file a person can copy or
    /// delete while the app has it open risks corruption. Unlike `.backup`, the copy stays.
    /// Returns whether the backup was made, so a restore can refuse to go on without one.
    @discardableResult
    public func backUpToFiles() async -> Bool {
        guard let workspace = workspace(), !isBackingUp else { return false }
        isBackingUp = true
        defer { isBackingUp = false }

        do {
            let folder = WorkspaceFiles.newBackupFolder(in: try Self.backupsDirectory())
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try await workspace.backupDatabase(
                destination: folder.appendingPathComponent(WorkspaceFiles.backupDatabaseName).path)
            let assets = try WorkspaceLocation.assetsURL()
            if WorkspaceFiles.hasContents(assets) {
                try FileManager.default.copyItem(
                    at: assets, to: folder.appendingPathComponent(WorkspaceFiles.backupAssetsName))
            }
            refreshDataFacts()
            return true
        } catch {
            Self.log.error("backing up to Files failed: \(FailureText.kind(error), privacy: .public): \(FailureText.detail(error), privacy: .private)")
            errorMessage = FailureText.message(error)
            return false
        }
    }

    private static func backupsDirectory() throws -> URL {
        let documents = try FileManager.default.url(
            for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let backups = documents.appendingPathComponent("Backups", isDirectory: true)
        if !FileManager.default.fileExists(atPath: backups.path) {
            try FileManager.default.createDirectory(at: backups, withIntermediateDirectories: true)
        }
        return backups
    }

    public func export(_ format: Format, includeSynced: Bool) async {
        guard let workspace = workspace(), isExporting == nil else { return }
        isExporting = format
        defer { isExporting = nil }
        shortfall = nil
        // One left by an export the app was closed on.
        removeExport()

        do {
            let url = try await write(format, from: workspace, includeSynced: includeSynced)
            ready = Ready(url: url, format: format)
        } catch {
            Self.log.error(
                "exporting \(format.rawValue, privacy: .public) failed: \(FailureText.kind(error), privacy: .public): \(FailureText.detail(error), privacy: .private)"
            )
            removeExport()
            errorMessage = FailureText.message(error)
        }
    }

    /// Called once the share sheet has gone, shared or not. Takes the whole folder, since only one
    /// export runs at a time and none starts while its sheet is up.
    func removeExport() {
        Self.removeTemporary(Self.exportsFolder, holding: "an export’s file")
    }

    private static let exportsFolder = FileManager.default.temporaryDirectory
        .appendingPathComponent("pikos-export", isDirectory: true)

    struct PageFile {
        let url: URL
        /// What the file is missing, in words.
        let shortfall: String?
    }

    /// One page as a file to share: its `.md`, or a zip of the `.md` and its images when it has any.
    /// Nil before the workspace opens.
    func pageFile(id: String) async throws -> PageFile? {
        guard let workspace = workspace() else { return nil }
        removeSharedPage()

        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("pikos-share", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        sharedPageFolder = root
        do {
            let written = try await workspace.exportPageMarkdown(
                pageId: id, destination: root.path, assetsDir: WorkspaceLocation.assetsURL().path)
            let file = URL(fileURLWithPath: written.file)
            let folder = file.deletingLastPathComponent()
            let hasImages = folder.path != root.path

            return PageFile(url: hasImages ? try await Self.zip(folder) : file, shortfall: written.shortfall)
        } catch {
            Self.log.error(
                "sharing page \(id, privacy: .public) failed: \(FailureText.kind(error), privacy: .public): \(FailureText.detail(error), privacy: .private)"
            )
            removeSharedPage()
            throw error
        }
    }

    /// Called once the share sheet has gone, shared or not.
    func removeSharedPage() {
        guard let folder = sharedPageFolder else { return }
        sharedPageFolder = nil
        Self.removeTemporary(folder, holding: "a shared page’s file")
    }

    private static func removeTemporary(_ folder: URL, holding contents: String) {
        let isWritten = FileManager.default.fileExists(atPath: folder.path)
        guard isWritten else { return }

        do {
            try FileManager.default.removeItem(at: folder)
        } catch {
            log.error("removing \(contents, privacy: .public) failed: \(FailureText.kind(error), privacy: .public)")
        }
    }

    private func write(
        _ format: Format, from workspace: Workspace, includeSynced: Bool
    ) async throws -> URL {
        let root = Self.exportsFolder
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let stamp = Self.stamp()

        switch format {
        case .csv:
            let url = root.appendingPathComponent("pikos-\(stamp).csv")
            try await workspace.exportCsv(includeSynced: includeSynced)
                .write(to: url, atomically: true, encoding: .utf8)
            return url

        case .ics:
            let url = root.appendingPathComponent("pikos-\(stamp).ics")
            try await workspace.exportIcs(includeSynced: includeSynced)
                .write(to: url, atomically: true, encoding: .utf8)
            return url

        case .backup:
            let url = root.appendingPathComponent("pikos-backup-\(stamp).sqlite")
            // `VACUUM INTO`, not bytes across the boundary: a multi-megabyte database shouldn't be a
            // Swift `String`.
            try await workspace.backupDatabase(destination: url.path)
            return url

        case .markdown:
            let directory = root.appendingPathComponent("pikos-markdown-\(stamp)", isDirectory: true)
            let missing = try await workspace.exportMarkdown(
                destination: directory.path,
                assetsDir: WorkspaceLocation.assetsURL().path,
                includeSynced: includeSynced)
            let archive = try await Self.zip(directory)
            shortfall = missing
            return archive
        }
    }

    /// A directory as a single `.zip`, which a share sheet can send anywhere. `.forUploading` is
    /// the only zip needing no third-party code, and its archive is a temporary file the
    /// coordinator owns, so it is moved before the block returns. Off the main actor, since a
    /// workspace full of images takes long enough to freeze the screen.
    private nonisolated static func zip(_ directory: URL) async throws -> URL {
        var coordinatorError: NSError?
        var copyError: Error?
        var result: URL?

        let destination = directory.deletingLastPathComponent()
            .appendingPathComponent(directory.lastPathComponent + ".zip")

        NSFileCoordinator().coordinate(
            readingItemAt: directory, options: [.forUploading], error: &coordinatorError
        ) { archive in
            do {
                try FileManager.default.moveItem(at: archive, to: destination)
                result = destination
            } catch {
                copyError = error
            }
        }

        if let coordinatorError { throw coordinatorError }
        if let copyError { throw copyError }
        guard let result else {
            throw CocoaError(.fileWriteUnknown)
        }
        return result
    }

    /// `2026-09-13T22-04-11`, matching the desktop's export filenames. The time uses hyphens
    /// because Files displays a colon as a slash.
    private static func stamp() -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd'T'HH-mm-ss"
        return formatter.string(from: Date())
    }
}
