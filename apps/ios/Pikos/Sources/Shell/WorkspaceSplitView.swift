import PikosSupport
import SwiftUI

/// The shell where there is room for the Mac's three panels: every view and folder as a sidebar,
/// the list, and the calendar or the open page.
///
/// The detail column is a stack on `Route.path` with the calendar at its root, so a page opened
/// from the list or from search sits over the week and Back returns to it. The surfaces are the
/// phone's own; only their arrangement is new.
struct WorkspaceSplitView: View {
    var body: some View {
        GeometryReader { geometry in
            WorkspacePanels(
                fitsSidebar: geometry.size.width >= WorkspacePanels.widthForAll,
                windowControlsHeight: windowControlsHeight(in: geometry))
        }
    }

    private func windowControlsHeight(in geometry: GeometryProxy) -> CGFloat {
        guard #available(iOS 26.0, *) else { return 0 }

        return geometry.containerCornerInsets.topLeading.height
    }
}

private struct WorkspacePanels: View {
    let fitsSidebar: Bool
    /// Measured on the window: the sidebar floats in a container of its own, which reports none.
    let windowControlsHeight: CGFloat

    static let widthForAll = sidebarWidth + listWidth + CalendarSpan.readableWeekWidth
    private static let sidebarWidth: CGFloat = 260
    private static let listWidth: CGFloat = 360

    @Environment(Route.self) private var route
    @Environment(WorkspaceStore.self) private var store
    @State private var drag = PageDragSession()
    @State private var columns: NavigationSplitViewVisibility

    /// Given its columns from the first frame, since the system otherwise opens a 13-inch held upright with
    /// the sidebar, which leaves the week's columns too narrow for a word.
    init(fitsSidebar: Bool, windowControlsHeight: CGFloat) {
        self.fitsSidebar = fitsSidebar
        self.windowControlsHeight = windowControlsHeight
        _columns = State(initialValue: Self.columns(fitsSidebar: fitsSidebar))
    }

    private static func columns(fitsSidebar: Bool) -> NavigationSplitViewVisibility {
        fitsSidebar ? .all : .doubleColumn
    }

    var body: some View {
        @Bindable var route = route

        NavigationSplitView(columnVisibility: $columns) {
            ScopeSwitcher(style: .sidebar)
                .safeAreaPadding(.top, windowControlsHeight)
                .toolbar(.hidden, for: .navigationBar)
                .navigationSplitViewColumnWidth(min: 220, ideal: Self.sidebarWidth, max: 320)
        } content: {
            PageListScreen()
                .bottomChrome {
                    if !route.isSelectingPages {
                        ShellBar(
                            pane: nil,
                            onSearch: { route.openSearch(replacing: true) },
                            onCapture: { route.presentQuickAdd(from: store, in: .split) }
                        )
                        .transition(.opacity)
                    }
                }
                .toolbar(.hidden, for: .navigationBar)
                .navigationSplitViewColumnWidth(min: 300, ideal: Self.listWidth, max: 440)
                .environment(\.isSidebarShown, columns == .all)
        } detail: {
            NavigationStack(path: $route.path) {
                CalendarScreen()
                    .toolbar(.hidden, for: .navigationBar)
                    .routeDestinations()
            }
        }
        .onChange(of: fitsSidebar) { _, fits in columns = Self.columns(fitsSidebar: fits) }
        // The system brings the sidebar back as a window widens, whether or not it fits here.
        .onChange(of: columns) { _, _ in
            if !fitsSidebar { columns = Self.columns(fitsSidebar: false) }
        }
        // For when the sidebar is folded away.
        .overlay { ScopeDrawer(opensFromEdge: !fitsSidebar) }
        .onDrop(of: [PageDragItem.type], delegate: PageDragWatch(drag: drag))
        .environment(drag)
    }
}
