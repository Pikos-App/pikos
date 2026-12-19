import Observation

/// The warning shown where the person is working while sync has stopped, in the status line's own
/// words. Hiding it lasts until the app next opens, and covers only the line it showed, so sync
/// stopping another way still shows.
@MainActor @Observable
public final class NotSyncingBanner {
    public private(set) var shown: SyncStatusLine?

    private var hiddenText: String?

    public init() {}

    public func update(_ status: SyncStatus?, line: SyncStatusLine) {
        let isStopped = status?.isStopped == true
        let isHidden = line.text == hiddenText
        shown = isStopped && !isHidden ? line : nil
    }

    public func hide() {
        hiddenText = shown?.text
        shown = nil
    }
}
