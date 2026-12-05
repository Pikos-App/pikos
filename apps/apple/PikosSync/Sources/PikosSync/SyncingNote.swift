import Observation

/// Whether the syncing note shows where the user is working: only once a fetch or send has run past
/// `shownAfter`, so the routine ones every few seconds don't flicker, and gone as soon as it ends.
@MainActor @Observable
public final class SyncingNote {
    public private(set) var isShown = false
    public private(set) var progress = SyncProgress()

    private let shownAfter: Duration
    private var waiting: Task<Void, Never>?

    public init(shownAfter: Duration = .seconds(1)) {
        self.shownAfter = shownAfter
    }

    public func update(_ status: SyncStatus?, toSend: Int) {
        progress.update(status, toSend: toSend)
        guard case .syncing = status else {
            waiting?.cancel()
            waiting = nil
            isShown = false
            return
        }
        guard waiting == nil else { return }

        waiting = Task { [shownAfter] in
            do {
                try await Task.sleep(for: shownAfter)
            } catch {
                return
            }
            isShown = true
        }
    }
}
