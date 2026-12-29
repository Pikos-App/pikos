/// Whether deleting everything or replacing it from a backup would lose or fight what sync is doing.
/// The Mac decides the same way in `icloud_settings.rs`, where it can count what waits at the moment
/// it's asked.
public enum UnsentGuard: Equatable, Sendable {
    case clear
    /// Wait: this many changes are on their way to iCloud, or none and changes are coming in.
    case sending(Int)
    /// These won't go by themselves soon, so waiting would be a dead end. The person is warned instead.
    /// Sync turned off counts, which leaves a way through when iCloud stays busy, and so do edits
    /// that wait for a newer Pikos.
    case stuck(Int)

    public init(status: SyncStatus?, toSend: Int, isUnderWay: Bool, needsUpdate: Bool) {
        let isStopped = status.map(\.isStopped) ?? true
        let onlyRefusedLeft = toSend <= (status?.refused ?? 0)

        if isUnderWay {
            self = .sending(toSend)
        } else if toSend == 0 {
            self = .clear
        } else if isStopped || onlyRefusedLeft || needsUpdate {
            self = .stuck(toSend)
        } else {
            self = .sending(toSend)
        }
    }

    public var isWaiting: Bool {
        if case .sending = self { return true }
        return false
    }
}
