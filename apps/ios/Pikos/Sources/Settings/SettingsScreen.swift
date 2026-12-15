import SwiftUI

/// Preferences, and what the app can tell you about itself, as a list of pages.
///
/// Deliberately shorter than the desktop's, whose tabs include keyboard shortcuts, window state
/// and an editor line width, none of which a phone has. Every row here is wired to something,
/// because a control that does nothing is indistinguishable from one that is broken.
struct SettingsScreen: View {
    @Environment(SettingsStore.self) private var settings
    @Environment(CalendarSyncStore.self) private var sync
    @Environment(\.dismiss) private var dismiss

    @State private var isResetConfirmed = false
    @State private var opensOn: SettingsDestination?

    init(opensOn: SettingsDestination?) {
        _opensOn = State(initialValue: opensOn)
    }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section {
                        NavigationLink {
                            AppearanceSettings()
                        } label: {
                            Label("Appearance", systemImage: "paintbrush")
                        }
                        NavigationLink {
                            CalendarSettings()
                        } label: {
                            Label("Calendar", systemImage: "calendar")
                        }
                        NavigationLink {
                            RemindersSettings()
                        } label: {
                            Label("Reminders", systemImage: "bell")
                        }
                        NavigationLink {
                            NewPagesSettings()
                        } label: {
                            Label("New pages", systemImage: "square.and.pencil")
                        }
                    }

                    Section {
                        if DeviceSync.isAvailable {
                            NavigationLink {
                                SettingsPage(title: "iCloud") { SyncSection() }
                            } label: {
                                Label("iCloud", systemImage: "icloud")
                            }
                        }
                        NavigationLink {
                            CalendarSyncScreen()
                        } label: {
                            LabeledContent {
                                Text(calendarSummary)
                            } label: {
                                Label("Calendar accounts", systemImage: "calendar.badge.plus")
                            }
                        }
                        NavigationLink {
                            YourDataSettings(closeSettings: { dismiss() })
                        } label: {
                            Label("Your data", systemImage: "externaldrive")
                        }
                    }

                    Section {
                        NavigationLink {
                            AboutSettings()
                        } label: {
                            Label("About", systemImage: "info.circle")
                        }
                    }

                    Section {
                        // On the button, not the screen: iOS shows the confirmation as a popover
                        // pointing at what it's attached to, and attached to the screen it pointed
                        // at a row near the top.
                        Button("Reset preferences", role: .destructive) {
                            isResetConfirmed = true
                        }
                        .confirmationDialog(
                            "Reset preferences?", isPresented: $isResetConfirmed, titleVisibility: .visible
                        ) {
                            Button("Reset", role: .destructive) { settings.resetAll() }
                            Button("Cancel", role: .cancel) {}
                        } message: {
                            Text("Theme, density, week start, default folder and reminders go back to their defaults.")
                        }
                    } footer: {
                        Text("Returns the settings above to their defaults. Your pages are not touched.")
                    }
                }
                .pikosFormRows()
            }
            .task { await sync.load() }
            .navigationTitle("Settings")
            .navigationDestination(item: $opensOn) { destination in
                switch destination {
                case .reminders: RemindersSettings()
                case .calendarAccounts: CalendarSyncScreen()
                }
            }
            .pikosFormStyle()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .keyboardShortcut(.cancelAction)
                }
            }
        }
    }

    /// How many calendars are mirroring, so the row says something without being opened. Counts
    /// enabled calendars rather than accounts: an account with every calendar off syncs nothing,
    /// and "1 account" would read as working.
    private var calendarSummary: String {
        let enabled = sync.accounts.flatMap(\.calendars).filter(\.enabled).count
        if sync.accounts.isEmpty { return String(localized: "None") }
        return String(localized: "\(enabled) syncing")
    }
}

/// A page of Settings that something outside it can open directly.
enum SettingsDestination: Hashable {
    case reminders
    case calendarAccounts
}
