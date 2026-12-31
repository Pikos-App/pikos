import Observation
import SwiftUI
import UIKit

/// The glass buttons at the top of a pane, with room between them for its name.
///
/// Drawn here rather than by the system's navigation bar for three reasons. Before iOS 26 the system's large
/// title can't be tapped, or open the folders under a held page. The list and the calendar are both alive in one
/// navigation stack, which has one bar. And side by side they need a bar each.
struct PaneHeader<Leading: View, Trailing: View>: View {
    @ViewBuilder let leading: () -> Leading
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        HStack(spacing: 6) {
            leading()
            Spacer(minLength: 0)
            trailing()
        }
        .clearsWindowControls(.leading)
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, 8)
        .background { ScrolledContentFade() }
        // The name and the buttons share one line: past this size the buttons broke mid-word ("Se-lect").
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }
}

/// Fades out what scrolls under a header. The system's own fade lets large text show through the name.
private struct ScrolledContentFade: View {
    var body: some View {
        VStack(spacing: 0) {
            Color.surfacePrimary
            LinearGradient(colors: [.surfacePrimary, .surfacePrimary.opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(height: 8)
        }
        .opacity(0.97)
        .ignoresSafeArea(edges: .top)
        .allowsHitTesting(false)
    }
}

/// Where a pane's large title is, which decides whether its name shows small in the bar.
///
/// Read only by the views that change with it: read by the list's own body, every row would be compared
/// again as the title passes under the bar.
@MainActor
@Observable
final class PaneTitleScroll {
    private(set) var isUnderBar = false

    @ObservationIgnored var titleBottom: CGFloat = .infinity { didSet { update() } }
    @ObservationIgnored var barBottom: CGFloat = 0 { didSet { update() } }

    private func update() {
        let isUnder = titleBottom <= barBottom
        if isUnderBar != isUnder { isUnderBar = isUnder }
    }
}

/// Lies over a title while a page is lifted, and opens the folders under one held there.
private struct HeldPageSpring: View {
    let onHold: () -> Void

    @Environment(PageDragSession.self) private var drag

    var body: some View {
        if drag.page != nil {
            SpringArea(drag: drag, onHold: onHold)
        }
    }
}

/// UIKit's spring loading rather than SwiftUI's, since only it says when a held page arrives and leaves. A list
/// scrolls for a page held at its top edge, which lies under the bar, and no spring opens while it does.
private struct SpringArea: UIViewRepresentable {
    let drag: PageDragSession
    let onHold: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(drag: drag) }

    func makeUIView(context: Context) -> UIView {
        let area = UIView()
        let onHold = onHold
        area.addInteraction(
            UISpringLoadedInteraction(interactionBehavior: context.coordinator, interactionEffect: nil) { _, _ in onHold() })
        return area
    }

    func updateUIView(_ area: UIView, context: Context) {}

    static func dismantleUIView(_ area: UIView, coordinator: Coordinator) {
        coordinator.drag.holdListStill(false)
    }

    final class Coordinator: NSObject, UISpringLoadedInteractionBehavior {
        let drag: PageDragSession

        init(drag: PageDragSession) { self.drag = drag }

        func shouldAllow(_ interaction: UISpringLoadedInteraction, with context: UISpringLoadedInteractionContext) -> Bool {
            drag.holdListStill(true)
            return true
        }

        func interactionDidFinish(_ interaction: UISpringLoadedInteraction) {
            drag.holdListStill(false)
        }
    }
}

/// The large title's place, over the list rather than in it: a list keeps a drag over its own rows from every
/// other drop target, so the title in it never hears of the page.
struct LargeTitleSpring: View {
    let scroll: PaneTitleScroll
    let onHold: () -> Void

    var body: some View {
        if !scroll.isUnderBar, scroll.titleBottom.isFinite {
            HeldPageSpring(onHold: onHold)
                .frame(height: scroll.titleBottom - scroll.barBottom)
        }
    }
}

/// A pane's name in its bar, once the large one has scrolled under it.
///
/// Its place takes a held page whether or not the name shows: a page held at the top of a list scrolls the
/// list back to its start, which takes the name away from under the finger.
struct SmallTitleSlot<Title: View>: View {
    let scroll: PaneTitleScroll
    /// Nil where the folders are already on screen.
    let onHold: (() -> Void)?
    @ViewBuilder let title: () -> Title

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack(alignment: .leading) {
            if scroll.isUnderBar {
                title()
                    .transition(reduceMotion ? .identity : .opacity.combined(with: .offset(y: 10)))
            }
        }
        .animation(reduceMotion ? nil : .pkQuick, value: scroll.isUnderBar)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .overlay {
            if let onHold { HeldPageSpring(onHold: onHold) }
        }
        .layoutPriority(1)
    }
}

extension View {
    /// Moves what tops a window past the close and resize dots iPadOS draws over its corner. A navigation
    /// bar moves its own.
    @ViewBuilder
    func clearsWindowControls(_ edge: Edge.Set) -> some View {
        if #available(iOS 26.0, *) {
            containerCornerOffset(edge, sizeToFit: true)
        } else {
            self
        }
    }

    /// A header's button on glass of its own, as tall as the system's bar buttons.
    func headerGlass() -> some View {
        self
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Capsule())
            .pointerHighlight(in: Capsule())
            .floatingSurface(in: Capsule(), interactive: true)
    }
}

/// A header's button with words on it.
struct HeaderTextButton: View {
    let title: LocalizedStringKey
    var weight: Font.Weight = .medium
    let action: () -> Void

    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(.subheadline, weight: weight))
                .foregroundStyle(isEnabled ? Color.textAction : Color.textDisabled)
                .lineLimit(1)
                .padding(.horizontal, 14)
                .headerGlass()
                .fixedSize()
        }
        .buttonStyle(HeaderButtonStyle())
    }
}

/// A header's button that is only a symbol. It has no glass of its own, so two can share one.
struct HeaderIconButton: View {
    let systemImage: String
    let label: LocalizedStringKey
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .symbolSize(17, weight: .medium, beside: .body)
                .foregroundStyle(.textSecondary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight(in: Circle())
        }
        .buttonStyle(HeaderButtonStyle())
        .accessibilityLabel(label)
    }
}

/// Dims under a finger: iOS 17's material, unlike glass, doesn't answer one.
struct HeaderButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.6 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// A press that dims rather than flashes: the desktop's hover, on a finger.
struct PressableRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(configuration.isPressed ? Color.surfaceHover : Color.clear)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
