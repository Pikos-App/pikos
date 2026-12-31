import PikosCore
import PikosSupport
import SwiftUI

/// The desktop's reminder dropdown, as a chip in the page header's byline.
///
/// Shown only on a scheduled page, since a reminder leads from a start. A timed page offers
/// the desktop's leads and an all-day page the day-before anchor. Tapping a lead the page has
/// takes it off. Stays editable on a page a calendar owns: reminders are the reader's.
struct ReminderChip: View {
    let pageId: String
    let isAllDay: Bool
    /// Held by the editor, whose page menu offers the same choices.
    @Binding var reminders: PageReminders

    @Environment(SettingsStore.self) private var settings
    @Environment(ReminderScheduler.self) private var scheduler

    var body: some View {
        let detail = PageDetail.reminder(reminders, isAllDay: isAllDay, settings: settings, scheduler: scheduler)

        Menu {
            ReminderMenuItems(pageId: pageId, isAllDay: isAllDay, reminders: $reminders)
        } label: {
            DetailChip(detail).touchLabel
        }
        .detailControl(detail)
    }

    static func shortLabel(_ minutes: Int64) -> String {
        switch minutes {
        case PageReminders.dayBefore: return String(localized: "Day before")
        case 0: return String(localized: "At start")
        case let days where days > 0 && days % 1440 == 0: return days == 1440 ? String(localized: "1 day") : String(localized: "\(days / 1440) days")
        case let hours where hours > 0 && hours % 60 == 0: return String(localized: "\(hours / 60) hr")
        default: return String(localized: "\(minutes) min")
        }
    }

    /// The desktop's labels for each choice.
    static func label(_ minutes: Int64) -> String {
        switch minutes {
        case PageReminders.dayBefore: return String(localized: "Day before at 9:00")
        case 0: return String(localized: "At the time")
        case 1440: return String(localized: "1 day before")
        case 60: return String(localized: "1 hour before")
        case let hours where hours > 0 && hours % 60 == 0:
            return String(localized: "\(hours / 60) hours before")
        default: return String(localized: "\(minutes) minutes before")
        }
    }
}

extension PageDetail {
    @MainActor
    static func reminder(
        _ reminders: PageReminders, isAllDay: Bool, settings: SettingsStore, scheduler: ReminderScheduler
    ) -> PageDetail {
        if reminders.isNever { return .reminder(.never, spoken: String(localized: "No reminder")) }

        let effective = reminders.effective(allDay: isAllDay, defaultMinutes: settings.defaultReminderMinutes)
        guard let first = effective.first else { return .reminder(.none, spoken: String(localized: "Remind")) }

        let lead = ReminderChip.shortLabel(first)
        let leads = effective.count == 1 ? lead : "\(lead) +\(effective.count - 1)"

        switch ReminderSilence(settings: settings, scheduler: scheduler) {
        case .remindersOff:
            return .reminder(
                .silenced(String(localized: "Reminders off")), spoken: String(localized: "\(leads), reminders off"))
        case .notificationsOff:
            return .reminder(
                .silenced(String(localized: "Notifications off")),
                spoken: String(localized: "\(leads), notifications off"))
        case nil: return .reminder(reminders.hasOwn ? .own : .byDefault, spoken: leads)
        }
    }
}

/// The switch that keeps every reminder on this phone from ringing, in the order Settings ›
/// Reminders shows them.
private enum ReminderSilence {
    case remindersOff
    case notificationsOff

    @MainActor
    init?(settings: SettingsStore, scheduler: ReminderScheduler) {
        if !settings.remindersEnabled {
            self = .remindersOff
        } else if scheduler.authorization == .denied {
            self = .notificationsOff
        } else {
            return nil
        }
    }

    var explanation: LocalizedStringKey {
        switch self {
        case .remindersOff: "Reminders are off"
        case .notificationsOff: "Notifications are off"
        }
    }
}

/// A scheduled page's reminder choices, as menu rows: the byline's chip and the page menu's Reminder.
struct ReminderMenuItems: View {
    let pageId: String
    let isAllDay: Bool
    @Binding var reminders: PageReminders

    @Environment(WorkspaceStore.self) private var store
    @Environment(SettingsStore.self) private var settings
    @Environment(ReminderScheduler.self) private var scheduler
    @Environment(Route.self) private var route

    var body: some View {
        if let silence = ReminderSilence(settings: settings, scheduler: scheduler) {
            Button {
                route.openReminderSettings()
            } label: {
                Text("Reminder settings")
                Text(silence.explanation)
                Image(systemName: "gearshape")
            }
            Divider()
        }
        Button {
            Task {
                reminders = reminders.isNever
                    ? await store.clearReminders(pageId: pageId)
                    : await store.setNeverRemind(pageId: pageId)
            }
        } label: {
            Label("None", systemImage: reminders.isNever ? "checkmark" : "bell.slash")
        }
        Divider()
        ForEach(PageReminders.choices(allDay: isAllDay), id: \.self) { choice in
            Button {
                Task { reminders = await store.toggleReminder(pageId: pageId, minutes: choice) }
            } label: {
                Label(
                    ReminderChip.label(choice),
                    systemImage: reminders.isOn(
                        choice, allDay: isAllDay, defaultMinutes: settings.defaultReminderMinutes)
                        ? "checkmark" : "bell")
            }
        }
        let hasDefault = !isAllDay
        if hasDefault && (reminders.hasOwn || reminders.isNever) {
            Divider()
            Button("Reset to default") {
                Task { reminders = await store.clearReminders(pageId: pageId) }
            }
        }
    }
}
