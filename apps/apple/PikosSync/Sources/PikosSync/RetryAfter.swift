import Foundation

/// When iCloud last said to wait before asking again. Apple's engine waits out a retry-after for
/// the syncs it schedules itself, but a fetch the app asks for runs at once, so a launch, a focus
/// or the timer would ask a busy iCloud again within seconds and be refused again.
struct RetryAfter {
    private var until: ContinuousClock.Instant?

    /// Holds asking until the time a busy iCloud gave. A failure that gave no time holds nothing,
    /// and a later one that gave a sooner time doesn't shorten a wait already given.
    mutating func failed(with status: SyncStatus, at now: ContinuousClock.Instant) {
        guard case .retrying(after: let seconds?) = status else { return }

        let given = now + .seconds(seconds)
        until = max(until ?? given, given)
    }

    func isWaiting(at now: ContinuousClock.Instant) -> Bool {
        guard let until else { return false }

        return now < until
    }
}
