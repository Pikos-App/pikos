import Foundation

/// One small value kept beside the workspace for the next launch, since iOS ends a suspended app
/// without telling it.
///
/// A file rather than `@SceneStorage`, whose values the simulator writes out but doesn't hand back to
/// this app when it is opened again, so no test could hold it.
///
/// `container` is the folder the workspace is in, and is passed in only by tests.
public struct KeptFile<Value: Codable & Sendable>: Sendable {
    private let name: String

    public init(name: String) {
        self.name = name
    }

    public func save(_ value: Value, in container: URL? = nil) throws {
        try JSONEncoder().encode(value).write(to: url(in: container), options: .atomic)
    }

    public func read(in container: URL? = nil) throws -> Value? {
        let file = try url(in: container)
        guard FileManager.default.fileExists(atPath: file.path) else { return nil }

        return try JSONDecoder().decode(Value.self, from: Data(contentsOf: file))
    }

    public func clear(in container: URL? = nil) throws {
        let file = try url(in: container)
        guard FileManager.default.fileExists(atPath: file.path) else { return }

        try FileManager.default.removeItem(at: file)
    }

    private func url(in container: URL?) throws -> URL {
        let container = try container ?? WorkspaceLocation.databaseURL().deletingLastPathComponent()

        return container.appendingPathComponent(name)
    }
}
