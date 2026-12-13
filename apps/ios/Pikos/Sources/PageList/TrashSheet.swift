import PikosCore
import PikosSupport
import SwiftUI

/// Recently deleted pages, the way back, and the way out for good.
///
/// Delete forever sits behind a swipe and the hold menu, never as a button beside Restore, since
/// a permanent delete next to a restore is the mis-tap this screen exists to recover from. Both
/// permanent deletes ask first.
struct TrashSheet: View {
    @Environment(WorkspaceStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    @State private var pages: [TrashedPage] = []
    @State private var isLoading = true
    @State private var deletingForever: TrashedPage?
    @State private var restoringToCalendar: TrashedPage?
    @State private var isAskingToEmpty = false

    var body: some View {
        NavigationStack {
            Group {
                if isLoading {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if pages.isEmpty {
                    ContentUnavailableView(
                        "Nothing deleted",
                        systemImage: "trash",
                        description: Text(
                            "Deleted pages appear here for \(store.trashRetentionDays) days."))
                } else {
                    List {
                        Group {
                            Section {
                                ForEach(pages, id: \.id) { page in
                                    row(page)
                                }
                            } footer: {
                                Text(retentionFooter)
                            }
                        }
                        .pikosFormRows()
                    }
                }
            }
            .navigationTitle("Trash")
            .pikosFormStyle()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .keyboardShortcut(.cancelAction)
                }
                if hasDestroyablePages {
                    ToolbarItem(placement: .bottomBar) {
                        Button("Empty trash", role: .destructive) { isAskingToEmpty = true }
                    }
                }
            }
            .confirmationDialog(
                "Delete this page forever?", isPresented: isAskingToDeleteForever, titleVisibility: .visible,
                presenting: deletingForever
            ) { page in
                Button("Delete forever", role: .destructive) {
                    Task {
                        await store.deleteForever(pageId: page.id)
                        await load()
                    }
                }
                Button("Cancel", role: .cancel) {}
            } message: { page in
                Text("“\(page.displayTitle)” will be gone for good. This cannot be undone.")
            }
            .restoreToCalendarQuestion($restoringToCalendar, onRestore: restore)
            .confirmationDialog("Empty the trash?", isPresented: $isAskingToEmpty, titleVisibility: .visible) {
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
            .task { await load() }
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
                    .lineLimit(2)
                detailLayout {
                    // Marked visibly, not only to VoiceOver: the retention sentence in the footer isn't true of
                    // these rows.
                    if page.isSynced {
                        Image(systemName: "calendar")
                            .accessibilityHidden(true)
                    }
                    if let folder = page.folderName {
                        Text(folder)
                    }
                    Text(Self.deletedLabel(page.deletedAt))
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
        // The leading swipe restores, as it completes on the list. The button stays for anyone who
        // does not swipe.
        .swipeActions(edge: .leading) {
            Button {
                askOrRestore(page)
            } label: {
                Label("Restore", systemImage: "arrow.uturn.backward")
            }
            .tint(.interactiveFill)
        }
        .swipeActions(edge: .trailing) {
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
            if !page.isSynced {
                Button(role: .destructive) {
                    deletingForever = page
                } label: {
                    Label("Delete forever", systemImage: "trash")
                }
            }
        }
    }

    private var isAskingToDeleteForever: Binding<Bool> {
        Binding(get: { deletingForever != nil }, set: { if !$0 { deletingForever = nil } })
    }

    private var hasDestroyablePages: Bool {
        pages.contains { !$0.isSynced }
    }

    private var emptyTrashMessage: String {
        let hasCalendarPages = pages.contains(where: \.isSynced)
        return hasCalendarPages
            ? String(
                localized: "Every page in the trash will be gone for good, except the ones a connected calendar still owns. Those stay so the calendar can't put them back.")
            : String(localized: "Every page in the trash will be gone for good. This cannot be undone.")
    }

    private func accessibleLabel(_ page: TrashedPage) -> String {
        var parts = [page.displayTitle]
        if let folder = page.folderName { parts.append("in \(folder)") }
        parts.append(Self.deletedLabel(page.deletedAt))
        if page.isSynced { parts.append("from a calendar, kept until it is deleted there") }
        return parts.joined(separator: ", ")
    }

    /// A page mirroring a calendar event is never purged: `purge_trashed_pages` routes every
    /// eligible row through the app's one delete, which keeps a mirror soft-deleted so its tombstone
    /// suppresses the upstream event, and destroying it would let the next sync re-create the page.
    /// So the retention sentence holds only for native pages, and the second appears only when a
    /// mirror row is on screen.
    private var retentionFooter: String {
        let base = String(localized: "Pages are removed permanently after \(store.trashRetentionDays) days.")
        guard pages.contains(where: \.isSynced) else { return base }
        return base + " " + String(localized: "Pages from a calendar stay here until they're deleted in the calendar.")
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
        Task {
            await store.restore(pageId: page.id)
            await load()
        }
    }

    private func load() async {
        isLoading = true
        pages = await store.trashedPages()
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
}
