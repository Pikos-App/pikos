import PikosCore
import PikosSupport
import SwiftUI

/// Connected calendars: accounts, which of their calendars mirror into Pikos, and a sync you
/// ask for. iOS can't run the desktop's five-minute poll, so this screen says what runs
/// instead.
struct CalendarSyncScreen: View {
    @Environment(CalendarSyncStore.self) private var sync
    @Environment(WorkspaceStore.self) private var store

    @State private var isAddPresented = false
    @State private var reconnecting: Reconnecting?
    @State private var question: Question?

    private static let rowPadding: CGFloat = 14

    /// Each of these deletes or overwrites pages, which neither a switch nor a menu item says.
    private enum Question {
        case disconnect(SyncAccount)
        case turnOff(SyncCalendar)
        case turnBackOn(SyncCalendar)
    }

    /// A wrapper because `sheet(item:)` needs `Identifiable` and `SyncAccount` is a generated
    /// record: a retroactive conformance could collide with a later regeneration, and
    /// `@retroactive` is Swift 6 syntax on a package still on tools 5.9.
    private struct Reconnecting: Identifiable {
        let account: SyncAccount
        var id: String { account.id }
    }

    var body: some View {
        Group {
            if sync.isUnread && sync.accounts.isEmpty {
                UnreadState(String(localized: "Couldn’t load your calendar accounts")) { await sync.load() }
                    .background(.surfaceTertiary)
            } else {
                accountList
            }
        }
        .navigationTitle("Calendar accounts")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await store.ensureStarted()
            await sync.load()
        }
        .sheet(isPresented: $isAddPresented) {
            CaldavAccountSheet(mode: .connect)
        }
        .sheet(item: $reconnecting) { target in
            CaldavAccountSheet(mode: .reconnect(target.account))
        }
        .alert(questionTitle, isPresented: isAsking, presenting: question) { question in
            switch question {
            case .disconnect(let account):
                Button("Disconnect") {
                    Task { await sync.disconnect(accountID: account.id) }
                }
                .keyboardShortcut(.defaultAction)
            case .turnOff(let calendar):
                Button("Turn off") { setEnabled(calendar, to: false) }
                    .keyboardShortcut(.defaultAction)
            case .turnBackOn(let calendar):
                Button("Turn on") { setEnabled(calendar, to: true) }
                    .keyboardShortcut(.defaultAction)
            }
            Button("Cancel", role: .cancel) {}
        } message: { question in
            switch question {
            case .disconnect:
                Text(
                    "Synced calendars will stop updating. Events you’ve edited or completed are kept; untouched synced events are removed."
                )
            case .turnOff:
                Text("Its events leave Pikos until you turn it back on. Anything you’ve changed stays.")
            case .turnBackOn(let calendar):
                Text(
                    calendar.detachedPages == 1
                        ? "You kept 1 page when this calendar was off. Turning it back on takes back their title, time, and folder. Anything you wrote on them stays."
                        : "You kept \(calendar.detachedPages) pages when this calendar was off. Turning it back on takes back their title, time, and folder. Anything you wrote on them stays."
                )
            }
        }
        .syncProblemAlert(isHeld: isAddPresented || reconnecting != nil)
    }

    private var accountList: some View {
        List {
            Group {
                if sync.isLoading && sync.accounts.isEmpty {
                    ProgressView().appearsLate().frame(maxWidth: .infinity)
                } else if sync.accounts.isEmpty {
                    Section {
                        Text("No calendars connected.")
                            .font(.footnote)
                            .foregroundStyle(.textSecondary)
                    } footer: {
                        Text(
                            "Connect iCloud or a CalDAV server, such as Fastmail or Nextcloud, and its events appear in Pikos as pages you can see but not edit."
                        )
                    }
                }

                ForEach(sync.accounts, id: \.account.id) { entry in
                    accountSection(entry)
                }

                Section {
                    Button {
                        isAddPresented = true
                    } label: {
                        Label("Add calendar account", systemImage: "plus")
                    }
                    .disabledFormButton(sync.isBusy)
                } footer: {
                    // Both limits said up front: a day-stale calendar reads as a bug to anyone who doesn't
                    // know what iOS allows.
                    VStack(alignment: .leading, spacing: 6) {
                        Text(
                            "Google accounts can only be added in Pikos for Mac, because signing in to Google needs a browser that can hand back to Pikos."
                        )
                        Text(
                            "Calendars sync when you open Pikos, when you ask, and in the background when iPhone allows it, which is on its own schedule rather than every few minutes."
                        )
                    }
                }
            }
            .pikosFormRows()
        }
        .pikosFormStyle()
        .refreshable { await sync.load() }
    }

    private var isAsking: Binding<Bool> {
        Binding(get: { question != nil }, set: { if !$0 { question = nil } })
    }

    private var questionTitle: String {
        switch question {
        case .disconnect(let account): return String(localized: "Disconnect \(account.displayName)?")
        case .turnOff(let calendar): return String(localized: "Turn \(calendar.displayName) off?")
        case .turnBackOn(let calendar): return String(localized: "Turn \(calendar.displayName) back on?")
        case nil: return ""
        }
    }

    @ViewBuilder
    private func accountSection(_ entry: SyncAccountWithCalendars) -> some View {
        Section {
            if entry.account.reconnectNeeded {
                // Above the calendars, because nothing below works: the scheduler skips a flagged account.
                Button {
                    reconnecting = Reconnecting(account: entry.account)
                } label: {
                    Label("Password rejected. Reconnect", systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.textDueSoon)
                }
            }

            ForEach(entry.calendars, id: \.id) { calendar in
                calendarRow(calendar)
            }

            Button {
                Task { await sync.sync(accountID: entry.account.id) }
            } label: {
                Label("Sync now", systemImage: "arrow.triangle.2.circlepath")
            }
            .disabledFormButton(sync.isBusy)

            Menu {
                Button {
                    Task { await sync.sync(accountID: entry.account.id, full: true) }
                } label: {
                    Label("Refresh from calendar", systemImage: "arrow.clockwise")
                }
                if !entry.account.reconnectNeeded {
                    Button { reconnecting = Reconnecting(account: entry.account) } label: {
                        Label("Reconnect…", systemImage: "key")
                    }
                }
                Button(role: .destructive) {
                    question = .disconnect(entry.account)
                } label: {
                    Label("Disconnect", systemImage: "minus.circle")
                }
            } label: {
                Label("More…", systemImage: "ellipsis.circle")
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(Self.rowPadding)
                    .contentShape(Rectangle())
            }
            // A menu takes taps only within its own size, so it fills the row and gives the space back.
            .padding(-Self.rowPadding)
            .disabledFormButton(sync.isBusy)
        } header: {
            HStack {
                Text(entry.account.displayName).sectionLabelStyle()
                if sync.busyAccountID == entry.account.id {
                    ProgressView().controlSize(.small)
                }
            }
        } footer: {
            SlowWorkText(usual: footer(for: entry), work: workLine(for: entry.account))
        }
    }

    private func calendarRow(_ calendar: SyncCalendar) -> some View {
        Toggle(
            calendar.displayName,
            isOn: Binding(get: { calendar.enabled }, set: { toggle(calendar, to: $0) })
        )
        .tint(.interactiveFill)
        .disabled(sync.isBusy)
    }

    private func toggle(_ calendar: SyncCalendar, to enabled: Bool) {
        let hasKeptPages = calendar.detachedPages > 0

        if !enabled {
            question = .turnOff(calendar)
        } else if hasKeptPages {
            question = .turnBackOn(calendar)
        } else {
            setEnabled(calendar, to: true)
        }
    }

    private func setEnabled(_ calendar: SyncCalendar, to enabled: Bool) {
        Task { await sync.setEnabled(calendarID: calendar.id, accountID: calendar.accountId, enabled: enabled) }
    }

    private func workLine(for account: SyncAccount) -> String? {
        guard sync.busyAccountID == account.id, let work = sync.work else { return nil }

        switch work {
        case .connecting: return String(localized: "Still connecting to \(account.displayName)…")
        case .readingEvents: return String(localized: "Still reading events from \(account.displayName)…")
        case .removingEvents: return String(localized: "Still removing events from \(account.displayName)…")
        }
    }

    /// The newest of its calendars' stamps, since syncing is per calendar and the account has none.
    private func footer(for entry: SyncAccountWithCalendars) -> String {
        if entry.calendars.isEmpty { return String(localized: "This account has no calendars.") }

        let hasNoneOn = !entry.calendars.contains(where: \.enabled)
        if hasNoneOn { return String(localized: "Turn on a calendar to see its events in Pikos.") }

        let stamps = entry.calendars.compactMap { $0.lastSyncedAt }
        guard let newest = stamps.max(), let at = StorageTimestamp.utc(newest) else {
            return String(localized: "Not synced yet.")
        }
        return String(localized: "Last synced \(at.formatted(.relative(presentation: .named))).")
    }
}
