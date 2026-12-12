import Foundation

/// The folder the share extension leaves items in for the app to file, one JSON file each. Files
/// rather than pages, because the app is the workspace's only writer.
///
/// `container` is the folder the workspace is in, and is passed in only by tests.
public enum SharedInbox {
    static let folderName = "shared"

    public static func save(_ item: SharedItem, at date: Date = Date(), in container: URL? = nil) throws {
        let folder = try folder(in: container)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)

        // The time first, so the names sort in the order things were shared.
        let milliseconds = Int(date.timeIntervalSince1970 * 1000)
        let file = folder.appendingPathComponent("\(milliseconds)-\(UUID().uuidString).json")
        try JSONEncoder().encode(item).write(to: file, options: .atomic)
    }

    /// The files not yet made into pages, oldest first.
    public static func waiting(in container: URL? = nil) throws -> [URL] {
        let folder = try folder(in: container)
        guard FileManager.default.fileExists(atPath: folder.path) else { return [] }

        let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        return files.filter { $0.pathExtension == "json" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    public static func read(_ file: URL) throws -> SharedItem {
        try JSONDecoder().decode(SharedItem.self, from: Data(contentsOf: file))
    }

    public static func remove(_ file: URL) throws {
        try FileManager.default.removeItem(at: file)
    }

    public static func clear(in container: URL? = nil) throws {
        let folder = try folder(in: container)
        guard FileManager.default.fileExists(atPath: folder.path) else { return }

        try FileManager.default.removeItem(at: folder)
    }

    private static func folder(in container: URL?) throws -> URL {
        let container = try container ?? WorkspaceLocation.databaseURL().deletingLastPathComponent()

        return container.appendingPathComponent(folderName, isDirectory: true)
    }
}
