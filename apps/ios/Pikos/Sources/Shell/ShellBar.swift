import SwiftUI

/// The one object at the bottom of the app: which pane fills the screen, search, and capture.
///
/// The desktop's document/calendar toggle at thumb height, with the page list standing in for
/// the document because a phone opens a page by pushing it. Search and capture share the bar so
/// nothing else floats over the content.
struct ShellBar: View {
    /// Nil when the list and the calendar are both on screen, which leaves search and capture.
    let pane: Binding<Route.Pane>?
    /// Only while the panes take turns: side by side, the bar already holds just search and capture.
    /// Shrinking folds the pane switch into one button and keeps search, so search is never more
    /// than a tap away.
    var isMinimized = false
    let onSearch: () -> Void
    let onCapture: () -> Void
    var onExpand: () -> Void = {}

    @Namespace private var selection
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(Route.self) private var route

    static let height: CGFloat = 56
    /// What content under the bar keeps clear so its last line can scroll above it.
    static let clearance: CGFloat = height + 20

    var body: some View {
        HStack(spacing: 4) {
            if isMinimized, let pane {
                expandButton(pane.wrappedValue)
            } else if let pane {
                paneSwitch(pane)
            }
            searchButton
                .padding(.leading, 2)
            captureButton
                .padding(.leading, 2)
        }
        .padding(6)
        .frame(height: Self.height)
        // A bar of fixed height: past this size its labels truncate to a letter, so a hold on a
        // control shows it large instead.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .floatingSurface(in: Capsule())
        .sensoryFeedback(.selection, trigger: pane?.wrappedValue)
    }

    private func paneSwitch(_ pane: Binding<Route.Pane>) -> some View {
        HStack(spacing: 4) {
            segment(.list, title: "List", systemImage: "list.bullet", pane: pane)
            segment(.week, title: "Calendar", systemImage: "calendar", pane: pane)
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isTabBar)
        .accessibilityIdentifier("Pane tabs")
    }

    private func segment(
        _ value: Route.Pane, title: LocalizedStringKey, systemImage: String, pane: Binding<Route.Pane>
    ) -> some View {
        let isSelected = pane.wrappedValue == value
        return Button {
            // A second tap on Calendar goes to today, as a second tap on a tab scrolls to the top.
            let isRetapOnCalendar = isSelected && value == .week && route.path.isEmpty
            if isRetapOnCalendar {
                route.showWeek(on: Date())
                route.calendarTopHour = nil
                return
            }
            // The first tap lands there too, wherever the calendar was left.
            if value == .week {
                route.calendarAnchor = Date()
                route.calendarTopHour = nil
            }

            // A segment always lands on its pane itself, never on a page left open over it.
            if !route.path.isEmpty {
                withTransaction(\.disablesAnimations, true) { route.path = [] }
            }
            withAnimation(reduceMotion ? nil : .pkQuick) { pane.wrappedValue = value }
        } label: {
            HStack(spacing: 7) {
                Image(systemName: systemImage)
                    // access-ok: a growing icon leaves "Calendar" too little room on a narrow phone.
                    .font(.system(size: 15, weight: .medium))
                Text(title)
                    .font(.pkUI)
            }
            .foregroundStyle(isSelected ? Color.textAction : Color.textSecondary)
            .padding(.horizontal, 16)
            .frame(maxHeight: .infinity)
            .background {
                if isSelected {
                    Capsule()
                        .fill(.surfaceSelected)
                        .matchedGeometryEffect(id: "selection", in: selection)
                }
            }
            .contentShape(Capsule())
            .pointerHighlight(in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityShowsLargeContentViewer { Label(title, systemImage: systemImage) }
    }

    /// The pane on screen, standing in for the whole bar while it is out of the way.
    private func expandButton(_ pane: Route.Pane) -> some View {
        let systemImage = pane == .list ? "list.bullet" : "calendar"

        return Button(action: onExpand) {
            Image(systemName: systemImage)
                .symbolSize(17, weight: .medium, beside: .body)
                .foregroundStyle(.textAction)
                .frame(width: 44, height: 44)
                .contentShape(Circle())
        }
        .buttonStyle(CaptureButtonStyle())
        .accessibilityLabel("Show the bar")
        .accessibilityShowsLargeContentViewer { Label("Show the bar", systemImage: systemImage) }
    }

    private var searchButton: some View {
        Button(action: onSearch) {
            Image(systemName: "magnifyingglass")
                .symbolSize(17, weight: .medium, beside: .body)
                .foregroundStyle(.textSecondary)
                .frame(width: 44, height: 44)
                .contentShape(Circle())
        }
        .buttonStyle(CaptureButtonStyle())
        .accessibilityLabel("Search")
        .accessibilityShowsLargeContentViewer { Label("Search", systemImage: "magnifyingglass") }
    }

    private var captureButton: some View {
        Button(action: onCapture) {
            Image(systemName: "plus")
                .symbolSize(18, weight: .semibold, beside: .body)
                .foregroundStyle(.textInverse)
                .frame(width: 44, height: 44)
                .background(Circle().fill(.textAction))
                .contentShape(Circle())
        }
        .buttonStyle(CaptureButtonStyle())
        .accessibilityLabel("New page")
        .accessibilityHint("Type a sentence and Pikos reads the date, priority and tags out of it")
        .accessibilityShowsLargeContentViewer { Label("New page", systemImage: "plus") }
    }
}

private struct CaptureButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .pointerHighlight(in: Circle())
            .scaleEffect(configuration.isPressed ? 0.92 : 1)
            .animation(.snappy(duration: 0.18), value: configuration.isPressed)
    }
}
