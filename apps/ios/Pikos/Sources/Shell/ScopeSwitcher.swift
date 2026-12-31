import PikosCore
import PikosSupport
import SwiftUI

/// Every place the list can be: the desktop's sidebar, drawn in from the left on a phone and
/// beside the list where the window has room for three panels.
///
/// It also carries the trash and Settings, so the top of the screen is a name and two tools.
struct ScopeSwitcher: View {
    enum Style {
        case drawer
        case sidebar
    }

    var style: Style = .drawer

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(\.dynamicTypeSize) private var typeSize

    @State private var hoveredFolderId: String?
    @State private var isNamingFolder = false
    @State private var newFolderName = ""
    @State private var renaming: Folder?
    @State private var renameText = ""
    @FocusState private var isNameFocused: Bool
    @ScaledMetric(relativeTo: .callout) private var iconColumn: CGFloat = 20

    var body: some View {
        switch style {
        case .drawer:
            // The shadow is the ground's alone: on the whole view it fell under every row.
            rows
                .background {
                    ground
                        .ignoresSafeArea()
                        .shadow(color: .black.opacity(0.14), radius: 24, x: 6)
                }
        case .sidebar:
            rows
                .background(ground)
        }
    }

    private var counts: WorkspaceStore.ViewCounts { store.viewCounts }

    private let ground = Color.surfaceTertiary

    private var rows: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 2) {
                row(.today, title: "Today", systemImage: "sun.max", color: .iconToday, count: counts.today)
                    .modifier(TakesDroppedPage(target: .today))
                row(.upcoming, title: "Upcoming", systemImage: "calendar", color: .iconUpcoming, count: counts.upcoming)
                row(.inbox, title: "Inbox", systemImage: "tray", color: .iconInbox, count: counts.inbox)
                    .modifier(TakesDroppedPage(target: .folder(nil)))

                sectionLabel("Folders") {
                    Button {
                        route.isSwitcherPresented = false
                        route.isFolderManagerPresented = true
                    } label: {
                        Text("Edit").touchTargetLabel(horizontal: 12)
                    }
                    .touchTargetControl(horizontal: 12)
                    .font(.pkUISm)
                    .foregroundStyle(.textAction)
                }
                // Named at the top of the folders, where the keyboard never covers it.
                if isNamingFolder {
                    rowLabel {
                        Image(systemName: "folder.badge.plus")
                            .symbolSize(14, weight: .medium, beside: .callout)
                            .foregroundStyle(.textAction)
                    } title: {
                        TextField("Folder name", text: $newFolderName, prompt: .placeholder("Folder name"))
                            .focused($isNameFocused)
                            .submitLabel(.done)
                            .onSubmit(createFolder)
                    } trailing: {
                        Button(action: createFolder) {
                            Text("Add").touchTargetLabel()
                        }
                        .touchTargetControl()
                        .font(.pkUI)
                        .foregroundStyle(.textAction)
                        .disabled(newFolderName.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
                ForEach(ownFolders, id: \.id) { folder in
                    folderRow(folder)
                        .modifier(TakesDroppedPage(target: .folder(folder.id)))
                }
                if !isNamingFolder {
                    Button {
                        newFolderName = ""
                        isNamingFolder = true
                        isNameFocused = true
                    } label: {
                        rowLabel {
                            Image(systemName: "plus")
                                .symbolSize(14, weight: .medium, beside: .callout)
                                .foregroundStyle(.textTertiary)
                        } title: {
                            Text("New folder").foregroundStyle(.textSecondary)
                        } trailing: {
                            EmptyView()
                        }
                    }
                    .buttonStyle(SwitcherRowStyle(isActive: false))
                }

                if !calendarFolders.isEmpty {
                    sectionLabel("Calendars") { EmptyView() }
                    ForEach(calendarFolders, id: \.id) { folder in
                        folderRow(folder)
                    }
                }
            }
            .padding(6)
        }
        .scrollBounceBehavior(.basedOnSize)
        .clearsWindowControls(.top)
        .safeAreaInset(edge: .bottom, spacing: 0) { footer }
        // Keyed on the workspace's version so a sidebar, which never closes, keeps its counts true.
        .task(id: store.dataVersion) { await store.readViewCounts() }
        .alert("Rename folder", isPresented: isRenaming, presenting: renaming) { folder in
            TextField("Name", text: $renameText)
            Button("Cancel", role: .cancel) {}
            Button("Rename") {
                let name = renameText
                Task { await store.renameFolder(id: folder.id, to: name) }
            }
            .keyboardShortcut(.defaultAction)
        }
    }

    private var isRenaming: Binding<Bool> {
        Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })
    }

    /// Named in the row it was asked for, then opened: a new folder is almost always wanted next.
    private func createFolder() {
        let name = newFolderName.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        Task {
            guard let folder = await store.createFolder(named: name) else { return }
            isNamingFolder = false
            store.scope = .folder(id: folder.id, name: folder.name)
            route.isSwitcherPresented = false
        }
    }

    private var footer: some View {
        // Side by side at accessibility sizes, each name is cut to a few letters.
        let layout =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))

        return layout {
            footerButton("Trash", systemImage: "trash") {
                route.isSwitcherPresented = false
                route.isTrashPresented = true
            }
            footerButton("Settings", systemImage: "gearshape") {
                route.isSwitcherPresented = false
                route.isSettingsPresented = true
            }
        }
        .background(ground.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(.borderSecondary).frame(height: 1) }
    }

    private func footerButton(_ title: LocalizedStringKey, systemImage: String, action: @escaping () -> Void)
        -> some View
    {
        Button(action: action) {
            Label(title, systemImage: systemImage)
                .font(.pkUI)
                .foregroundStyle(.textSecondary)
                .frame(maxWidth: .infinity, minHeight: 48)
                .contentShape(Rectangle())
                .pointerHighlight(in: RoundedRectangle(cornerRadius: 10, style: .continuous).inset(by: 4))
        }
        .buttonStyle(PressableRowStyle())
    }

    // MARK: - Rows

    private func row(
        _ scope: WorkspaceStore.Scope, title: LocalizedStringKey, systemImage: String, color: Color, count: Int
    ) -> some View {
        let isActive = store.scope == scope
        return Button {
            choose(scope)
        } label: {
            rowLabel {
                Image(systemName: systemImage)
                    .symbolSize(15, beside: .callout)
                    .foregroundStyle(color)
            } title: {
                Text(title)
            } trailing: {
                countLabel(count)
            }
        }
        .buttonStyle(SwitcherRowStyle(isActive: isActive))
        .accessibilityAddTraits(isActive ? .isSelected : [])
    }

    private func folderRow(_ folder: Folder) -> some View {
        let scope = WorkspaceStore.Scope.folder(id: folder.id, name: folder.name)
        let isActive = store.scope == scope
        let name = folder.name.isEmpty ? String(localized: "Untitled") : folder.name
        let count = counts.folders[folder.id] ?? 0

        return Button {
            choose(scope)
        } label: {
            rowLabel {
                FolderDot(Color(hex: folder.color) ?? .textDisabled, beside: .callout)
            } title: {
                Text(name)
            } trailing: {
                countLabel(count)
                    .opacity(showsCount(of: folder, isActive: isActive) ? 1 : 0)
            }
        }
        .buttonStyle(SwitcherRowStyle(isActive: isActive))
        .accessibilityLabel(count > 0 ? "\(name), \(countText(count))" : name)
        .accessibilityAddTraits(isActive ? .isSelected : [])
        .onHover { isOver in
            if isOver {
                hoveredFolderId = folder.id
            } else if hoveredFolderId == folder.id {
                hoveredFolderId = nil
            }
        }
        .contextMenu {
            // The drawer closes on a delete, since the notice and its Undo are drawn under it.
            FolderMenu(folder: folder) {
                renameText = folder.name
                renaming = folder
            } afterDelete: {
                route.isSwitcherPresented = false
            }
        }
    }

    /// Always in view beside the list, a folder's count shows as the Mac's sidebar shows it: on the
    /// selected row or under a pointer. The drawer is opened to choose from and a finger can't hover,
    /// so it shows them all, as the Mac's switcher does in a narrow window.
    private func showsCount(of folder: Folder, isActive: Bool) -> Bool {
        style == .drawer || isActive || hoveredFolderId == folder.id
    }

    private func rowLabel<Icon: View, Title: View, Trailing: View>(
        @ViewBuilder icon: () -> Icon, @ViewBuilder title: () -> Title,
        @ViewBuilder trailing: () -> Trailing
    ) -> some View {
        // Beside a name at accessibility sizes, a count leaves too little room for "Upcoming" on one line.
        let titleAndCount =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: 12))

        return HStack(spacing: 12) {
            icon().frame(width: iconColumn)
            titleAndCount {
                title()
                    .font(.pkBody)
                    .lineLimit(.titleLines(at: typeSize))
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                trailing()
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    @ViewBuilder
    private func countLabel(_ count: Int) -> some View {
        if count > 0 {
            Text(countText(count))
                .font(.pkUISm)
                .monospacedDigit()
                .modifier(RollingCount(value: count))
                .foregroundStyle(.textTertiary)
        }
    }

    private func countText(_ count: Int) -> String { count > 99 ? "99+" : "\(count)" }

    private func sectionLabel<Trailing: View>(_ title: LocalizedStringKey, @ViewBuilder trailing: () -> Trailing)
        -> some View
    {
        HStack {
            Text(title).sectionLabelStyle()
            Spacer()
            trailing()
        }
        .padding(.horizontal, 12)
        .padding(.top, 14)
        .padding(.bottom, 4)
    }

    private func choose(_ scope: WorkspaceStore.Scope) {
        store.scope = scope
        route.isSwitcherPresented = false
    }

    // MARK: - Folders

    private var ownFolders: [Folder] {
        store.folders.filter { !$0.isExternalCalendar }
    }

    private var calendarFolders: [Folder] {
        store.folders.filter(\.isExternalCalendar)
    }
}

private enum PageDropTarget {
    /// Filed into the folder, or the Inbox for nil. A calendar's folder is never one: the
    /// workspace refuses a page filed into one.
    case folder(String?)
    /// Sent to today as the swipe's Today sends it, keeping its time and length.
    case today

    /// A page already there, or one a calendar owns, has nowhere to go.
    func accepts(_ page: PageFacts) -> Bool {
        guard !page.scheduleLocked else { return false }

        switch self {
        case .folder(let folderId):
            return page.folderId != folderId
        case .today:
            return true
        }
    }
}

/// A row a lifted page can be dropped on.
private struct TakesDroppedPage: ViewModifier {
    let target: PageDropTarget

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(PageDragSession.self) private var drag
    @State private var isTargeted = false
    @State private var folderDrops = 0

    func body(content: Content) -> some View {
        content
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(isTargeted ? Color.surfaceHover : Color.clear))
            .onDrop(
                of: [PageDragItem.type],
                delegate: PageDropDelegate(drag: drag, target: target, isTargeted: $isTargeted) { page in
                    if case .folder = target { folderDrops += 1 }
                    route.isSwitcherPresented = false
                    Task { await deliver(page) }
                })
            .sensoryFeedback(Landing.Kind.moved.feedback, trigger: folderDrops)
    }

    private func deliver(_ page: PageFacts) async {
        switch target {
        case .folder(let folderId):
            await store.file(page, toFolder: folderId)
        case .today:
            await store.send(page, to: .today)
        }
    }
}

private struct PageDropDelegate: DropDelegate {
    let drag: PageDragSession
    let target: PageDropTarget
    @Binding var isTargeted: Bool
    let onDrop: @MainActor (PageFacts) -> Void

    private var accepts: Bool {
        guard let page = drag.page else { return false }
        return target.accepts(page)
    }

    func validateDrop(info: DropInfo) -> Bool {
        drag.candidate != nil && info.hasItemsConforming(to: [PageDragItem.type])
    }

    func dropEntered(info: DropInfo) {
        isTargeted = accepts
    }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        drag.beat()
        if isTargeted != accepts { isTargeted = accepts }
        return DropProposal(operation: accepts ? .move : .forbidden)
    }

    func dropExited(info: DropInfo) {
        isTargeted = false
    }

    func performDrop(info: DropInfo) -> Bool {
        isTargeted = false
        guard accepts else { return false }
        return drag.land(info, then: onDrop)
    }
}

private struct SwitcherRowStyle: ButtonStyle {
    let isActive: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(.textPrimary)
            .fontWeight(isActive ? .medium : .regular)
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(
                        isActive
                            ? Color.surfaceNavSelected
                            : (configuration.isPressed ? Color.surfaceHover : Color.clear))
            )
    }
}
