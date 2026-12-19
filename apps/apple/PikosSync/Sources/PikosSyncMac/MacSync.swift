#if os(macOS)
    import AppKit
    import CloudKit
    import PikosSync
    import os

    /// Started and stopped by the Mac app's Rust as Settings turns sync on and off. Sends what
    /// changed every few seconds, since the app's writes don't notify the transport, and fetches on
    /// focus and on a timer as well as on push. Each status it reports becomes the line Settings
    /// shows.
    @available(macOS 14.0, *)
    final class MacSync: @unchecked Sendable {
        static let shared = MacSync()
        private static let log = Logger(subsystem: "app.pikos", category: "sync")
        private static let sendEvery: Duration = .seconds(5)
        private static let fetchEvery: Duration = .seconds(120)

        private let store = RustReplicaStore()
        private var starter: SyncStarter<CloudKitSync>?
        private var timers: [Task<Void, Never>] = []
        private var focusObservers: [NSObjectProtocol] = []
        @MainActor private var status: SyncStatus?
        @MainActor private var lastFailure: SyncStatusLine.Failure?
        @MainActor private var progress = SyncProgress()
        @MainActor private var catchUp = CatchUp()
        /// Lines are written in the order they were asked for, so the last one written is current.
        @MainActor private var writing: Task<Void, Never>?

        /// Starts and stops run in the order Rust called them, so turning sync off and straight back
        /// on can't end with it off.
        private let order = NSLock()
        private var tail: Task<Void, Never>?

        func enqueue(_ step: @escaping @Sendable (MacSync) async -> Void) {
            order.lock()
            defer { order.unlock() }
            let previous = tail
            tail = Task {
                await previous?.value
                await step(self)
            }
        }

        func start(container: String, zone: String) async {
            guard starter == nil else { return }
            let container = CKContainer(identifier: container)
            let store = store
            let report: @Sendable (SyncStatus) async -> Void = { [weak self] in await self?.report($0) }
            let starter = SyncStarter<CloudKitSync> {
                if let held = try await CloudKitSync.held(store: store, container: container) {
                    await report(held)
                    return nil
                }

                let joined = try await CloudKitSync.join(store: store, container: container, ownZone: zone)
                let engine = CloudKitSync(store: store, container: container, zoneName: joined) {
                    status in
                    Self.log.info("status: \(String(describing: status), privacy: .public)")
                    Task { await report(status) }
                }
                try await engine.start()
                Self.log.info("started in \(joined, privacy: .public)")
                return engine
            } failed: { error in
                Self.log.error("\(SyncFailure.logLine("start", error), privacy: .public)")
                await report(SyncFailure.status(for: error))
            }
            self.starter = starter
            await report(.syncing())

            await MainActor.run {
                NSApplication.shared.registerForRemoteNotifications()
                focusObservers = [
                    NotificationCenter.default.addObserver(
                        forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main
                    ) { [weak self] _ in
                        Task { await self?.fetch(with: starter) }
                    },
                    NotificationCenter.default.addObserver(
                        forName: NSApplication.didResignActiveNotification, object: nil, queue: .main
                    ) { [weak self] _ in
                        Task { @MainActor in self?.catchUp.appLeft() }
                    },
                ]
            }
            await fetch(with: starter)

            timers = [
                Task.detached {
                    while !Task.isCancelled {
                        try? await Task.sleep(for: Self.sendEvery)
                        await starter.localChangesHappened()
                    }
                },
                Task.detached { [weak self] in
                    while !Task.isCancelled {
                        try? await Task.sleep(for: Self.fetchEvery)
                        await self?.fetch(with: starter)
                    }
                },
            ]
        }

        func stop() async {
            timers.forEach { $0.cancel() }
            timers = []
            await MainActor.run {
                focusObservers.forEach { NotificationCenter.default.removeObserver($0) }
                focusObservers = []
                status = nil
            }
            await starter?.stop()
            starter = nil
        }

        @MainActor private func fetch(with starter: SyncStarter<CloudKitSync>) async {
            catchUp.fetchStarted(isInUse: NSApplication.shared.isActive)
            if catchUp.isRunning {
                Task { await writeLine() }
            }

            await starter.fetchNow()

            let wasCatchingUp = catchUp.isRunning
            catchUp.fetchEnded(isInUse: NSApplication.shared.isActive)
            if wasCatchingUp {
                await writeLine()
            }
        }

        @MainActor private func report(_ status: SyncStatus) async {
            guard starter != nil else { return }

            self.status = status
            if case .failed(let message) = status {
                lastFailure = .init(message: message, at: Date())
            }
            await writeLine()
        }

        @MainActor private func writeLine() async {
            let previous = writing
            let next = Task {
                await previous?.value
                await writeCurrentLine()
            }
            writing = next
            await next.value
        }

        @MainActor private func writeCurrentLine() async {
            var summary: (pending: Int, needsUpdate: Bool, lastFetch: Date?, lastSent: Date?, lastReceived: Date?)?
            do {
                summary = try await store.summary()
            } catch {
                Self.log.error("reading what waits to send failed: \(error.localizedDescription, privacy: .public)")
            }
            guard starter != nil, let status else { return }

            let line = SyncStatusLine(
                status: status,
                queue: .init(
                    toSend: summary?.pending ?? 0,
                    needsUpdate: summary?.needsUpdate ?? false,
                    lastFetch: summary?.lastFetch,
                    lastSent: summary?.lastSent,
                    lastReceived: summary?.lastReceived,
                    lastFailure: lastFailure))
            progress.update(status, toSend: summary?.pending ?? 0, isCatchingUp: catchUp.isRunning)
            do {
                try await store.report(line, status: status, progress: progress)
            } catch {
                // The line is how a failure reaches Settings, so the log is all that's left.
                Self.log.error(
                    "handing the status line to Settings failed: \(error.localizedDescription, privacy: .public); it would have said: \(line.text, privacy: .public)"
                )
            }
        }
    }

    @_cdecl("pikos_sync_start")
    public func pikosSyncStart(_ container: UnsafePointer<CChar>, _ zone: UnsafePointer<CChar>) {
        let container = String(cString: container)
        let zone = String(cString: zone)
        guard #available(macOS 14.0, *) else { return }
        MacSync.shared.enqueue { await $0.start(container: container, zone: zone) }
    }

    @_cdecl("pikos_sync_stop")
    public func pikosSyncStop() {
        guard #available(macOS 14.0, *) else { return }
        MacSync.shared.enqueue { await $0.stop() }
    }

    /// `state` is newline-separated; the caller frees the reply with `pikos_sync_report_free`.
    @_cdecl("pikos_sync_report")
    public func pikosSyncReport(_ state: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
        let os = "macOS \(ProcessInfo.processInfo.operatingSystemVersionString)"
        let state = String(cString: state).components(separatedBy: "\n") + [os]
        return strdup(SyncReport.text(state: state, log: SyncReport.readLog()))
    }

    @_cdecl("pikos_sync_report_free")
    public func pikosSyncReportFree(_ report: UnsafeMutablePointer<CChar>?) {
        free(report)
    }
#endif
