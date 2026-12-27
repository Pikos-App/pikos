import Foundation

/// What the person needs to do about sync's state, if anything.
public enum SyncAction: Equatable, Sendable {
    case none
    /// Join the iCloud account now signed in, merging this device's pages into it.
    case useThisAccount
    /// Send this device's pages to iCloud again, after its copy there was deleted or became unreadable.
    case uploadAgain
}

/// The line Settings shows under the sync switch, and the action it offers.
public struct SyncStatusLine: Equatable, Sendable {
    public var text: String
    public var action: SyncAction

    /// What waits on this device and when it last moved, read from the workspace when the status
    /// changes. Last sent and last received are what show a stuck device from either side: one that
    /// stopped sending reads as long since sent on itself and long since received on the other.
    public struct Queue: Equatable, Sendable {
        public var toSend: Int
        public var needsUpdate: Bool
        public var lastFetch: Date?
        public var lastSent: Date?
        public var lastReceived: Date?
        /// Kept after sync recovers, so a failure that came and went still shows.
        public var lastFailure: Failure?

        public init(
            toSend: Int, needsUpdate: Bool, lastFetch: Date?, lastSent: Date? = nil,
            lastReceived: Date? = nil, lastFailure: Failure? = nil
        ) {
            self.toSend = toSend
            self.needsUpdate = needsUpdate
            self.lastFetch = lastFetch
            self.lastSent = lastSent
            self.lastReceived = lastReceived
            self.lastFailure = lastFailure
        }
    }

    public struct Failure: Equatable, Sendable {
        public var message: String
        public var at: Date

        public init(message: String, at: Date) {
            self.message = message
            self.at = at
        }
    }

    public init(status: SyncStatus?, queue: Queue, now: Date = Date()) {
        guard let status else {
            self.init(text: "Off", action: .none)
            return
        }

        switch status {
        case .noAccount:
            self.init(
                text: "Sign in to iCloud in the Settings app to sync. Your changes are saved on this device until then.",
                action: .none)
        case .accountSettingUp:
            self.init(text: "Finish setting up iCloud in the Settings app to sync.", action: .none)
        case .accountRestricted:
            self.init(text: "iCloud is restricted on this device, so Pikos can’t sync.", action: .none)
        case .accountChanged:
            self.init(
                text: "This device is signed in to a different iCloud account, so sync is paused.",
                action: .useThisAccount)
        case .zoneDeleted:
            self.init(
                text: "Pikos’s data was deleted from iCloud, so sync is paused.",
                action: .uploadAgain)
        case .encryptionReset:
            self.init(
                text: "iCloud can no longer read what this device sent, so sync is paused.",
                action: .uploadAgain)
        case .storageFull:
            self.init(
                text: "Your iCloud storage is full, so sync is paused. Free some up or get more in the Settings app. Your changes are saved on this device and send once there’s room.",
                action: .none)
        case .deviceFull:
            self.init(
                text: "This device is out of space, so sync is paused. Free some up and it carries on by itself.",
                action: .none)
        case .offline:
            self.init(
                text: "iCloud can’t be reached. Your changes are saved on this device and sync once you’re back online.",
                action: .none)
        case .retrying(let after):
            self.init(text: Self.retrying(after: after), action: .none)
        case .failed(let message):
            self.init(text: "Couldn’t sync: \(message)", action: .none)
        case .syncing:
            self.init(text: Self.withReassurance(Self.syncing(queue), queue), action: .none)
        case .upToDate:
            self.init(text: Self.withReassurance(Self.settled(queue, unsent: 0, cause: nil, now: now), queue), action: .none)
        case .unsent(let count, let cause):
            self.init(
                text: Self.withReassurance(Self.settled(queue, unsent: count, cause: cause, now: now), queue),
                action: .none)
        }
    }

    /// Why records weren't sent, in words a person can act on or pass on. The fallback keeps the
    /// code's name, since that's what a bug report needs.
    static func reason(_ cause: UnsentCause) -> String {
        guard case .refused(let code) = cause else { return "this device couldn’t prepare them" }

        switch code {
        case .limitExceeded: return "too large for iCloud"
        case .invalidArguments: return "iCloud rejected a field in them"
        case .serverRejectedRequest: return "iCloud rejected them"
        case .permissionFailure: return "iCloud didn’t allow them"
        case .assetFileNotFound, .assetFileModified: return "an image file was missing or changed"
        case .incompatibleVersion: return "iCloud needs a newer Pikos"
        default: return "iCloud error \(SyncFailure.name(code))"
        }
    }

    private static func retrying(after: TimeInterval?) -> String {
        let when: String
        switch after {
        case let seconds? where seconds > 90:
            when = "in about \(Int((seconds / 60).rounded())) minutes"
        case .some:
            when = "in a minute"
        case nil:
            when = "shortly"
        }
        return "iCloud is busy right now. Sync tries again by itself \(when)."
    }

    init(text: String, action: SyncAction) {
        self.text = text
        self.action = action
    }

    /// Someone who has just imported thousands of pages watches this line and wonders what they may
    /// do meanwhile. Importing more isn't offered, since `UnsentGuard` has it wait. Everything is safe because the queue is kept in the workspace, so a quit or an
    /// update only resumes the send at the next launch.
    static let reassurance =
        "You can keep editing, or quit and update Pikos: what’s waiting stays on this device and sends at the next launch."

    private static func withReassurance(_ text: String, _ queue: Queue) -> String {
        let isWaiting = queue.toSend > 0
        return isWaiting ? "\(text). \(reassurance)" : text
    }

    private static func syncing(_ queue: Queue) -> String {
        switch queue.toSend {
        case 0: "Syncing…"
        case 1: "Sending 1 change"
        default: "Sending \(queue.toSend.formatted()) changes"
        }
    }

    private static func settled(_ queue: Queue, unsent: Int, cause: UnsentCause?, now: Date) -> String {
        var parts: [String] = []
        if queue.toSend > 0 {
            parts.append(queue.toSend == 1 ? "1 change waiting to send" : "\(queue.toSend.formatted()) changes waiting to send")
        } else {
            parts.append("Up to date")
        }
        if unsent > 0 {
            let why = cause.map { (unsent == 1 ? ": " : ", mainly: ") + reason($0) } ?? ""
            parts.append("\(unsent) couldn’t be sent\(why)")
        }
        if queue.needsUpdate {
            parts.append("some changes need a newer Pikos")
        }
        if let lastSent = queue.lastSent {
            parts.append("sent \(Self.ago(lastSent, now: now))")
        }
        if let lastReceived = queue.lastReceived {
            parts.append("received \(Self.ago(lastReceived, now: now))")
        }
        if let lastFetch = queue.lastFetch {
            parts.append("checked \(Self.ago(lastFetch, now: now))")
        }
        if let failure = queue.lastFailure {
            // Apple's messages end in a full stop, and the line is joined with its own.
            let message = failure.message.trimmingCharacters(in: CharacterSet(charactersIn: "."))
            parts.append("last failed \(Self.ago(failure.at, now: now)): \(message)")
        }

        return parts.joined(separator: " · ")
    }

    /// A fetch stamped a moment after `now` read as "in 0 seconds", and seconds are noise in a line
    /// that's only redrawn when the status changes.
    private static let justNow: TimeInterval = 60

    private static func ago(_ date: Date, now: Date) -> String {
        let isRecent = now.timeIntervalSince(date) < justNow
        if isRecent { return "just now" }

        return RelativeDateTimeFormatter().localizedString(for: date, relativeTo: now)
    }
}
