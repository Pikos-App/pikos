#if DEBUG
    import Foundation
    import PikosCore
    import PikosSupport

    /// The pages a UI test asks for before launch, so it doesn't type them into Quick Add. Read only
    /// beside `WorkspaceLocation.workspaceOverrideKey`, so they can't land in a real workspace.
    @MainActor
    enum StartingPages {
        /// Lines as Quick Add takes them.
        private struct Request: Decodable {
            let pages: [String]
            let folders: [String: [String]]
        }

        /// The day the starter pages are planted from, days back when a test asks, since a test can't
        /// wait for theirs to pass.
        static var firstLaunch: Date {
            let daysAgo = ProcessInfo.processInfo.environment["PIKOS_PLANTED_DAYS_AGO"].flatMap(Int.init) ?? 0
            return Calendar.current.date(byAdding: .day, value: -daysAgo, to: Date()) ?? Date()
        }

        static func seed(_ store: WorkspaceStore) async {
            let environment = ProcessInfo.processInfo.environment
            let hasOwnWorkspace = environment[WorkspaceLocation.workspaceOverrideKey]?.isEmpty == false
            guard hasOwnWorkspace, let json = environment["PIKOS_START_PAGES"] else { return }

            let request: Request
            do {
                request = try JSONDecoder().decode(Request.self, from: Data(json.utf8))
            } catch {
                fatalError("PIKOS_START_PAGES isn't the pages a test asks for: \(error)")
            }

            for line in request.pages {
                await add(line, to: nil, store)
            }
            for (name, lines) in request.folders.sorted(by: { $0.key < $1.key }) {
                guard let folder = await store.createFolder(named: name) else {
                    fatalError("couldn't make the folder \(name) a test starts with")
                }
                for line in lines {
                    await add(line, to: folder.id, store)
                }
            }

            // Each add says where its page went, which would be on screen as the test begins.
            store.notice = nil
        }

        private static func add(_ line: String, to folderId: String?, _ store: WorkspaceStore) async {
            let created = await store.createFromQuickAdd(line, folderId: folderId)
            if created.isEmpty { fatalError("couldn't add the page a test starts with: \(line)") }
        }
    }
#endif
