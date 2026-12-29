import SwiftUI

/// Preferences, and what the app can tell you about itself, as a list of pages.
///
/// Deliberately shorter than the desktop's, whose tabs include keyboard shortcuts, window state
/// and an editor line width, none of which a phone has. Every row here is wired to something,
/// because a control that does nothing is indistinguishable from one that is broken.
struct SettingsScreen: View {
    @Environment(SettingsStore.self) private var settings
    @Environment(CalendarSyncStore.self) private var sync
    @Environment(DeviceSync.self) private var deviceSync
    @Environment(WorkspaceStore.self) private var store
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
                                LabeledContent {
                                    if deviceSync.isStopped { warning("Not syncing") }
                                } label: {
                                    Label("iCloud", systemImage: "icloud")
                                        .labelStyle(RowLabelStyle())
                                }
                            }
                        }
                        NavigationLink {
                            CalendarSyncScreen()
                        } label: {
                            LabeledContent {
                                calendarSummary
                            } label: {
                                Label("Calendar accounts", systemImage: "calendar.badge.plus")
                                    .labelStyle(RowLabelStyle())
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
                        Button("Reset settings", role: .destructive) {
                            isResetConfirmed = true
                        }
                        .confirmationDialog(
                            "Reset settings?", isPresented: $isResetConfirmed, titleVisibility: .visible
                        ) {
                            Button("Reset") { settings.resetAll() }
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
            .labelStyle(RowLabelStyle())
            .task {
                await store.ensureStarted()
                await sync.load()
            }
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
    /// and "1 account" would read as working. Says nothing until the accounts have been read.
    @ViewBuilder
    private var calendarSummary: some View {
        let isKnown = !sync.isLoading && !sync.isUnread
        let needsPassword = sync.accounts.contains { $0.account.reconnectNeeded }
        let enabled = sync.accounts.flatMap(\.calendars).filter(\.enabled).count

        if needsPassword {
            warning("Reconnect")
        } else if !sync.accounts.isEmpty {
            Text("\(enabled) syncing")
        } else if isKnown {
            Text("None")
        }
    }

    private func warning(_ words: LocalizedStringKey) -> some View {
        Text(words).foregroundStyle(.textDueSoon)
    }
}

/// A page of Settings that something outside it can open directly.
enum SettingsDestination: Hashable {
    case reminders
    case calendarAccounts
}

/// Without its icon at the accessibility sizes, where the two side by side break "Reminders" in half.
/// `LabeledContent` doesn't hand the list's style to its label, so a row that uses one sets its own.
private struct RowLabelStyle: LabelStyle {
    @Environment(\.dynamicTypeSize) private var typeSize

    func makeBody(configuration: Configuration) -> some View {
        if typeSize.isAccessibilitySize {
            configuration.title
        } else {
            Label(configuration)
        }
    }
}
