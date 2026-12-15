import PikosSupport
import SwiftUI
import os

extension View {
    /// Offer to let Pikos ring the reminders that arrived without anyone here setting one.
    func reminderOffer() -> some View {
        modifier(ReminderOffer())
    }
}

/// The notice shown instead of the system's prompt when sync or a calendar brings the first
/// reminders (PKOS-0238). It waits its turn behind any other notice and comes back after one
/// replaces it, until Allow or Close answers it: missed, it would leave the reminders silent.
private struct ReminderOffer: ViewModifier {
    @Environment(WorkspaceStore.self) private var store
    @Environment(ReminderScheduler.self) private var reminders
    @Environment(DeviceSync.self) private var deviceSync

    @State private var offered: WorkspaceStore.Notice?

    private static let declined = KeptFile<Bool>(name: "reminder-offer-declined.json")
    private static let log = Logger(subsystem: "app.pikos", category: "reminders")

    func body(content: Content) -> some View {
        let canOffer = reminders.isWaitingForPermission && store.notice == nil

        content
            .onChange(of: canOffer, initial: true) { _, canOffer in
                if canOffer { offer() }
            }
            .onChange(of: reminders.isWaitingForPermission) { _, isWaiting in
                if !isWaiting { withdraw() }
            }
    }

    private func offer() {
        guard !wasDeclined else { return }

        let message =
            deviceSync.isOn
            ? String(localized: "Reminders from your other devices can ring here")
            : String(localized: "Reminders can ring here")
        let notice = WorkspaceStore.Notice(
            message,
            action: .init(title: String(localized: "Allow")) { await reminders.allow() },
            onClose: decline)
        offered = notice
        store.notice = notice
    }

    /// Settings or a reminder set here can settle it while the notice is up.
    private func withdraw() {
        guard let offered, store.notice == offered else { return }

        store.notice = nil
    }

    private var wasDeclined: Bool {
        do {
            return try Self.declined.read() ?? false
        } catch {
            Self.log.error("couldn't read whether reminders were declined: \(FailureText.kind(error), privacy: .public)")
            return false
        }
    }

    private func decline() {
        do {
            try Self.declined.save(true)
        } catch {
            Self.log.error("couldn't keep that reminders were declined: \(FailureText.kind(error), privacy: .public)")
        }
    }
}
