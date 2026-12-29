#if DEBUG
    import Foundation
    import PikosCore
    import PikosSync

    /// A large fetch from iCloud for a UI test, since no simulator reaches iCloud. The records are a
    /// second workspace's own, and arrive through the store the real sync applies them with.
    enum PretendedSync {
        /// How many pages the test asked another device to have, from `PIKOS_SYNC_ARRIVING`.
        static let pageCount = ProcessInfo.processInfo.environment["PIKOS_SYNC_ARRIVING"].flatMap(Int.init)

        /// About what CloudKit hands over in one go.
        private static let batchSize = 200

        static func arrive(
            _ count: Int, in workspace: Workspace, onApplied: @escaping @Sendable () async -> Void
        ) async throws {
            let folder = FileManager.default.temporaryDirectory
                .appendingPathComponent("pretended-sync-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: folder) }

            let other = try await Workspace.open(path: folder.appendingPathComponent("pikos.sqlite").path)
            _ = try await other.createPages(
                pages: (1...count).map { index in
                    NewPage(
                        title: "From iCloud \(index)", content: plainTextToDocument(text: "Written on another device"),
                        scheduledStart: WallClockDay.string(from: Date()))
                })
            _ = try await other.startSync()
            _ = try await workspace.startSync()

            let sender = WorkspaceReplicaStore(workspace: other, onApplied: {})
            let receiver = WorkspaceReplicaStore(workspace: workspace, onApplied: onApplied)
            while true {
                let names = try await sender.pendingRecords(limit: batchSize).map(\.name)
                if names.isEmpty { return }

                let built = try await sender.buildRecords(names: names)
                try await receiver.applyRecords(built.map(\.record))
                _ = try await sender.recordsSent(built.map { (name: $0.record.name, builtAt: $0.builtAt) })
            }
        }
    }
#endif
