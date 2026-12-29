import PikosCore
import PikosSupport
import SwiftUI

/// Recently deleted pages, the way back, and the way out for good.
///
/// Delete forever sits behind a swipe and the hold menu, never as a button beside Restore, since
/// a permanent delete next to a restore is the mis-tap this screen exists to recover from. Both
/// permanent deletes ask first. Restore is a word where the desktop has an icon, since a phone has
/// no tooltip to name one.
struct TrashSheet: View {
    @Environment(WorkspaceStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    @State private var pages: [TrashedPage] = []
    @State private var isLoading = true
    @State private var isUnread = false
    @State private var deletingForever: TrashedPage?
    @State private var restoringToCalendar: TrashedPage?
    @State private var isAskingToEmpty = false

    var body: some View {
        NavigationStack {
            Group {
                if isLoading {
                    ProgressView().appearsLate().frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if isUnread {
                    UnreadState(String(localized: "Couldn’t load the trash")) { await load() }
                } else if pages.isEmpty {
                    EmptyState(String(localized: "Nothing deleted"), systemImage: "trash") {
                        Text(retentionRule)
                    }
                    .frame(maxHeight: .infinity)
                } else {
                    List {
                        Group {
                            Text(retentionRule)
                                .font(.footnote)
                                .foregroundStyle(.textTertiary)
                                .listRowSeparator(.hidden)
                            ForEach(pages, id: \.id) { page in
                                row(page)
                            }
                        }
                        .listRowBackground(Color.surfacePrimary)
                        .listRowSeparatorTint(.borderSecondary)
                    }
                    .listStyle(.plain)
                    .scrollContentBackground(.hidden)
                }
            }
            .background(.surfacePrimary)
            .sheetNotice()
            .navigationTitle("Trash")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .keyboardShortcut(.cancelAction)
                }
                if hasDestroyablePages {
                    ToolbarItem(placement: .bottomBar) {
                        Button("Empty trash…", role: .destructive) { isAskingToEmpty = true }
                            // The bar draws a destructive role in black.
                            .tint(.statusOverdue)
                            .foregroundStyle(.statusOverdue)
                            .confirmationDialog(
                                "Empty the trash?", isPresented: $isAskingToEmpty, titleVisibility: .visible
                            ) {
                                Button("Empty trash", role: .destructive) {
                                    Task {
                                        await store.emptyTrash()
                                        await load()
                                    }
                                }
                                Button("Cancel", role: .cancel) {}
                            } message: {
                                Text(emptyTrashMessage)
                            }
                    }
                }
            }
            // Read again as pages change under it: a restore, or Undo on a delete made just before.
            .task(id: store.dataVersion) { await load() }
        }
    }

    private func row(_ page: TrashedPage) -> some View {
        let stacks = typeSize.isAccessibilitySize
        let rowLayout =
            stacks
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline))
        let detailLayout =
            stacks ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: 6))

        return rowLayout {
            VStack(alignment: .leading, spacing: 2) {
                Text(page.displayTitle)
                    .font(.pkBodyMedium)
                    .foregroundStyle(.textPrimary)
                    .lineLimit(2)
                detailLayout {
                    Text(page.displayFolder)
                    if !stacks {
                        Text(verbatim: "·").accessibilityHidden(true)
                    }
                    Text(Self.deletedLabel(page.deletedAt))
                    // Marked visibly, not only to VoiceOver: the 30-day rule isn't true of these rows.
                    if page.isSynced {
                        Text("Synced")
                            .foregroundStyle(.textTertiary)
                            .padding(.horizontal, 4)
                            .background(.surfaceHover, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                    }
                }
                .font(.caption)
                .foregroundStyle(.textSecondary)
            }
            if !stacks {
                Spacer(minLength: 8)
            }
            Button("Restore") { askOrRestore(page) }
                .font(.callout)
                .buttonStyle(.borderless)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibleLabel(page))
        .swipeActions(edge: .trailing) {
            Button {
                askOrRestore(page)
            } label: {
                Label("Restore", systemImage: "arrow.uturn.backward")
            }
            .tint(.interactiveFill)
            if !page.isSynced {
                Button {
                    deletingForever = page
                } label: {
                    Label("Delete forever", systemImage: "trash")
                }
                .tint(.swipeDestructive)
            }
        }
        .contextMenu {
            Button {
                askOrRestore(page)
            } label: {
                Label("Restore", systemImage: "arrow.uturn.backward")
            }
            Divider()
            Button(role: .destructive) {
                deletingForever = page
            } label: {
                Label("Delete forever…", systemImage: "trash")
                if page.isSynced {
                    Text("Delete it in its calendar, or disconnect the calendar first.")
                }
            }
            .disabled(page.isSynced)
        }
        .confirmationDialog(
            "Delete this page forever?", isPresented: isAskingToDeleteForever(page), titleVisibility: .visible
        ) {
            Button("Delete forever", role: .destructive) {
                Task {
                    await store.deleteForever(pageId: page.id)
                    await load()
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("“\(page.displayTitle)” will be gone for good. You can’t undo this.")
        }
        .restoreToCalendarQuestion(question($restoringToCalendar, about: page), onRestore: restore)
    }

    private func isAskingToDeleteForever(_ page: TrashedPage) -> Binding<Bool> {
        let asked = question($deletingForever, about: page)
        return Binding(get: { asked.wrappedValue != nil }, set: { if !$0 { asked.wrappedValue = nil } })
    }

    /// The page a question is about, only for that page's own row: iOS points a question at the view
    /// it's attached to.
    private func question(_ asked: Binding<TrashedPage?>, about page: TrashedPage) -> Binding<TrashedPage?> {
        Binding(
            get: { asked.wrappedValue?.id == page.id ? asked.wrappedValue : nil }, set: { asked.wrappedValue = $0 })
    }

    private var hasDestroyablePages: Bool {
        pages.contains { !$0.isSynced }
    }

    private var emptyTrashMessage: String {
        let hasCalendarPages = pages.contains(where: \.isSynced)
        return hasCalendarPages
            ? String(
                localized: "Every page in the trash will be gone for good, except the ones a connected calendar still owns. Those stay so the calendar can’t put them back.")
            : String(localized: "Every page in the trash will be gone for good. You can’t undo this.")
    }

    private func accessibleLabel(_ page: TrashedPage) -> String {
        var parts = [page.displayTitle]
        parts.append("in \(page.displayFolder)")
        parts.append(Self.deletedLabel(page.deletedAt))
        if page.isSynced { parts.append("from a calendar, kept until it is deleted there") }
        return parts.joined(separator: ", ")
    }

    /// A page mirroring a calendar event is never purged: `purge_trashed_pages` routes every
    /// eligible row through the app's one delete, which keeps a mirror soft-deleted so its tombstone
    /// suppresses the upstream event, and destroying it would let the next sync re-create the page.
    /// So the retention sentence holds only for native pages, and the second appears only when a
    /// mirror row is on screen.
    private var retentionRule: String {
        let base = String(localized: "Deleted pages go after \(store.trashRetentionDays) days.")
        guard pages.contains(where: \.isSynced) else { return base }
        return base + " " + String(localized: "Pages from a calendar stay here until they’re deleted in the calendar.")
    }

    /// Any other page comes back as it was, so only a calendar's page has something to ask about.
    private func askOrRestore(_ page: TrashedPage) {
        if page.isSynced {
            restoringToCalendar = page
        } else {
            restore(page)
        }
    }

    private func restore(_ page: TrashedPage) {
        Task { await store.restoreFromTrash(page) }
    }

    private func load() async {
        let read = await store.trashedPages()
        pages = read ?? []
        isUnread = read == nil
        isLoading = false
    }

    /// Whole days since the UTC stamp, as the Mac counts them: the trash's promise is made in days,
    /// and a finer unit would disagree with the sweep that acts on it. A malformed stamp shows raw
    /// rather than as an invented date.
    private static func deletedLabel(_ stamp: String) -> String {
        guard let deleted = StorageTimestamp.utc(stamp) else { return stamp }

        let days = max(0, Int(Date().timeIntervalSince(deleted) / 86_400))
        switch days {
        case 0: return String(localized: "Deleted today")
        case 1: return String(localized: "Deleted yesterday")
        default: return String(localized: "Deleted \(days) days ago")
        }
    }
}

extension View {
    /// Asks before a calendar's page leaves the trash, while `page` is set.
    func restoreToCalendarQuestion(
        _ page: Binding<TrashedPage?>, onRestore: @escaping (TrashedPage) -> Void
    ) -> some View {
        let isAsking = Binding(get: { page.wrappedValue != nil }, set: { if !$0 { page.wrappedValue = nil } })
        let title = page.wrappedValue?.displayTitle ?? ""

        return confirmationDialog(
            String(localized: "Restore “\(title)”?"), isPresented: isAsking, titleVisibility: .visible,
            presenting: page.wrappedValue
        ) { page in
            Button("Restore") { onRestore(page) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text(
                "Restoring gives this page back to its calendar, which takes back its title, time, and folder. Anything you wrote on it stays."
            )
        }
    }
}

extension TrashedPage {
    fileprivate var displayTitle: String {
        title.isEmpty ? String(localized: "Untitled") : title
    }

    fileprivate var displayFolder: String { folderName ?? String(localized: "Inbox") }
}
