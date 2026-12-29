import Observation
import PikosCore
import PikosSupport
import SwiftUI
import os

/// Connected calendars, and the operations the phone can perform on them.
///
/// Its own store: a page list fails when the database does, this fails when a server is down,
/// a password rotated or the phone offline, each needing its own sentence. Nothing polls: iOS
/// suspends an in-process timer within seconds, so a sync runs on foreground return, the OS
/// background refresh, or request.
@MainActor
@Observable
public final class CalendarSyncStore {
    public private(set) var accounts: [SyncAccountWithCalendars] = []
    public private(set) var isLoading = true
    /// The last read failed, so an empty `accounts` doesn't mean there are none.
    public private(set) var isUnread = false

    /// The last thing that went wrong, and whether retrying is worth it: a network failure is
    /// worth retrying unchanged, a rejected password is not.
    public struct Problem: Identifiable {
        public let id = UUID()
        public let message: String
        public let isRetryable: Bool
    }

    public var problem: Problem?

    /// Which account is mid-operation, so only its row shows a spinner.
    public private(set) var busyAccountID: String?

    /// What a long operation is waiting on, so the screen can say it.
    public enum Work {
        case connecting
        case readingEvents
        case removingEvents
    }

    public private(set) var work: Work?

    private func begin(_ work: Work, account: String) {
        busyAccountID = account
        self.work = work
    }

    private func finish() {
        busyAccountID = nil
        work = nil
    }

    private let workspace: @MainActor () -> Workspace?
    private static let log = Logger(subsystem: "app.pikos", category: "calendar")

    /// Takes the workspace as a closure: `WorkspaceStore` opens it asynchronously, so capturing
    /// `nil` once would leave this unable to do anything.
    public init(workspace: @escaping @MainActor () -> Workspace?) {
        self.workspace = workspace
    }

    public func load() async {
        guard let workspace = workspace() else { return }
        isLoading = true
        do {
            accounts = try await workspace.syncStatus()
            isUnread = false
        } catch {
            isUnread = true
            record(error, doing: "read the accounts")
        }
        isLoading = false
    }

    /// Connect a CalDAV server; returns whether it worked, so the sheet knows whether to close.
    /// Discovery runs before anything is stored, so a wrong URL or password leaves no
    /// half-connected account.
    public func connect(baseURL: String, username: String, password: String) async -> Bool {
        guard let workspace = workspace() else { return false }
        begin(.connecting, account: Self.connecting)
        defer { finish() }
        do {
            _ = try await workspace.connectCaldav(
                baseUrl: baseURL.trimmingCharacters(in: .whitespacesAndNewlines),
                username: username.trimmingCharacters(in: .whitespacesAndNewlines),
                password: password)
            await load()
            return true
        } catch {
            record(error, doing: "connect an account")
            return false
        }
    }

    /// Swap a password that stopped working. Takes the password alone, so a typo can't create a
    /// second account instead of repairing this one.
    public func reconnect(accountID: String, password: String) async -> Bool {
        guard let workspace = workspace() else { return false }
        begin(.connecting, account: accountID)
        defer { finish() }
        do {
            _ = try await workspace.reconnectCaldav(accountId: accountID, password: password)
        } catch {
            record(error, doing: "reconnect", account: accountID)
            return false
        }

        await sync(accountID: accountID)
        return true
    }

    public func disconnect(accountID: String) async {
        guard let workspace = workspace() else { return }
        begin(.removingEvents, account: accountID)
        defer { finish() }
        do {
            try await workspace.disconnectSyncAccount(accountId: accountID)
            await load()
        } catch {
            record(error, doing: "disconnect", account: accountID)
        }
    }

    /// Turning a calendar on syncs its account at once: nothing here polls, so
    /// otherwise its events wait for the next return to the foreground.
    public func setEnabled(calendarID: String, accountID: String, enabled: Bool) async {
        guard let workspace = workspace() else { return }
        begin(enabled ? .readingEvents : .removingEvents, account: accountID)
        defer { finish() }
        do {
            _ = try await workspace.setCalendarEnabled(
                syncCalendarId: calendarID, enabled: enabled)
        } catch {
            record(error, doing: "turn a calendar \(enabled ? "on" : "off")", account: accountID)
            return
        }

        // Before the sync too, or its switch goes back to off until the events are in.
        await load()
        if enabled { await sync(accountID: accountID) }
    }

    /// Sync one account now. `full` discards every cursor and re-reads
    /// everything, which is the repair path rather than the everyday one.
    public func sync(accountID: String, full: Bool = false) async {
        guard let workspace = workspace() else { return }
        begin(.readingEvents, account: accountID)
        defer { finish() }
        let asked = ContinuousClock.now
        do {
            let results =
                full
                ? try await workspace.resyncAccountFully(accountId: accountID)
                : try await workspace.syncAccountNow(accountId: accountID)
            Waiting.record(.calendarSync, since: asked)
            await load()
            reportIfAnythingWentWrong(results)
        } catch {
            record(error, doing: full ? "resync fully" : "sync", account: accountID)
        }
    }

    /// Sync every connected account that can be synced, at the two moments the process is known
    /// to run: foreground return and the OS background refresh. `quiet` because an automatic
    /// failure isn't the user's problem right now. An account flagged for reconnection is
    /// skipped: its password is already rejected.
    public func syncAll(quiet: Bool) async {
        guard let workspace = workspace() else { return }
        let accounts: [SyncAccountWithCalendars]
        do {
            accounts = try await workspace.syncStatus()
        } catch {
            record(error, doing: "read the accounts", shown: !quiet)
            return
        }
        for entry in accounts where !entry.account.reconnectNeeded {
            begin(.readingEvents, account: entry.account.id)
            let asked = ContinuousClock.now
            do {
                let results = try await workspace.syncAccountNow(accountId: entry.account.id)
                Waiting.record(.calendarSync, since: asked)
                reportIfAnythingWentWrong(results, shown: !quiet)
            } catch {
                record(error, doing: "sync", account: entry.account.id, shown: !quiet)
            }
            finish()
        }
        lastAutomaticSyncAt = Date()
        await load()
    }

    /// When the last automatic pass ran, so an app switch doesn't sync every time.
    private var lastAutomaticSyncAt: Date?

    private var staleSync: Task<Void, Never>?

    /// How long before a foreground return or a pull on the list syncs. Longer than the
    /// desktop's poll because each costs a network round trip on battery. Counted either way round, so
    /// a clock set back doesn't hold the next sync off until it catches up.
    public static let staleAfter: TimeInterval = 15 * 60

    /// Sync if it has been a while, waiting for a pass already under way rather than starting
    /// another. Returns whether one ran, so the caller knows to re-read its pages.
    public func syncIfStale() async -> Bool {
        if let staleSync {
            await staleSync.value
            return true
        }

        if let last = lastAutomaticSyncAt, abs(Date().timeIntervalSince(last)) < Self.staleAfter {
            return false
        }

        let pass = Task { await syncAll(quiet: true) }
        staleSync = pass
        await pass.value
        staleSync = nil

        return true
    }

    /// `connect` has no account id yet, so it borrows a sentinel to drive the
    /// same spinner.
    public static let connecting = "connecting"

    public var isBusy: Bool { busyAccountID != nil }

    /// A sync can report per-calendar trouble without throwing. Saying nothing there makes
    /// "Sync" look like it works.
    private func reportIfAnythingWentWrong(_ results: [CalendarSyncResult], shown: Bool = true) {
        for result in results where result.status != "synced" {
            Self.log.notice("calendar \(result.calendarId, privacy: .public) didn't sync: \(result.status, privacy: .public)")
        }
        guard shown else { return }

        if results.contains(where: { $0.status == "reconnectNeeded" }) {
            problem = Problem(
                message: String(localized: "The server rejected the saved password. Reconnect the account to fix it."),
                isRetryable: false)
        } else if results.contains(where: { $0.status == "offline" }) {
            problem = Problem(
                message: String(localized: "Your events are as they were. Check your connection, then sync again."),
                isRetryable: true)
        }
    }

    /// `Network` is separated: the only failure both routine and worth retrying unchanged, and
    /// the data layer's message for it names a URL rather than the problem. Logged even when an
    /// automatic pass keeps it off screen, since the log is then its only trace.
    private func record(_ error: Error, doing: String, account: String? = nil, shown: Bool = true) {
        Self.log.error(
            "couldn't \(doing, privacy: .public)\(account.map { " \($0)" } ?? "", privacy: .public): \(FailureText.kind(error), privacy: .public): \(FailureText.detail(error), privacy: .private)"
        )
        guard shown else { return }

        // Capitalised, as UniFFI spells it.
        if let error = error as? WorkspaceError, case .Network = error {
            problem = Problem(
                message: String(localized: "Check the address and your connection."),
                isRetryable: true)
        } else {
            problem = Problem(message: FailureText.message(error), isRetryable: false)
        }
    }
}
