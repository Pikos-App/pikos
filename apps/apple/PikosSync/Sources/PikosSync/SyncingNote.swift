import Observation

/// Whether the syncing note shows where the user is working: only once a fetch or send has run past
/// `shownAfter` and `SyncProgress` has something to say of it, so the routine ones every few seconds
/// show nothing, and gone as soon as it ends.
@MainActor @Observable
public final class SyncingNote {
    public var isShown: Bool { hasRunLong && progress.isCounted }
    public private(set) var progress = SyncProgress()

    private var hasRunLong = false

    private let shownAfter: Duration
    private var waiting: Task<Void, Never>?

    public init(shownAfter: Duration = .seconds(1)) {
        self.shownAfter = shownAfter
    }

    public func update(_ status: SyncStatus?, toSend: Int, isCatchingUp: Bool = false) {
        progress.update(status, toSend: toSend, isCatchingUp: isCatchingUp)
        guard progress.isUnderWay else {
            waiting?.cancel()
            waiting = nil
            hasRunLong = false
            return
        }
        guard waiting == nil else { return }

        waiting = Task { [shownAfter] in
            do {
                try await Task.sleep(for: shownAfter)
            } catch {
                return
            }
            hasRunLong = true
        }
    }
}
