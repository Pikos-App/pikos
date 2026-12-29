import SwiftUI
import UIKit
import WebKit

/// The row or block a page was opened from, which it grows out of and folds back into. One page can be
/// in the list, on the calendar and in search at once, so its id alone doesn't say which.
enum PageSource: Hashable {
    case row(String)
    case searchResult(String)
    /// By the block's own id, since a repeating page has one a day.
    case block(String)
    case upNext(String)
}

extension EnvironmentValues {
    /// Shared by the stack's sources and the pages it opens.
    @Entry var pageZoom: Namespace.ID?
}

extension View {
    /// Pages opened from `source` grow out of this view.
    func pageSource(_ source: PageSource) -> some View {
        modifier(PageSourceMark(source: source))
    }

    /// Grow out of `source`, following the finger on the way back. Nil, for a page opened from no row or
    /// block, is a plain push, and so are Reduce Motion and iOS 17.
    func zooms(from source: PageSource?) -> some View {
        modifier(PageZoom(source: source))
    }
}

private struct PageSourceMark: ViewModifier {
    let source: PageSource

    @Environment(\.pageZoom) private var zoom

    func body(content: Content) -> some View {
        if #available(iOS 18, *), let zoom {
            content.matchedTransitionSource(id: source, in: zoom) {
                // A row draws no ground of its own, and the list would show through it as it moves.
                $0.background(Color.surfacePrimary)
            }
        } else {
            content
        }
    }
}

private struct PageZoom: ViewModifier {
    let source: PageSource?

    /// Kept from when the page opened: changing branch below would build its editor again.
    @State private var isPlain = UIAccessibility.isReduceMotionEnabled
    @Environment(\.pageZoom) private var zoom

    func body(content: Content) -> some View {
        if #available(iOS 18, *), !isPlain, let source, let zoom {
            content
                .background(StrayDragKeeper())
                .navigationTransition(.zoom(sourceID: source, in: zoom))
        } else {
            content
        }
    }
}

/// Leaves the swipe back to close the page, as after a push. iOS closes a zoomed one on a drag down too,
/// wherever its text is scrolled to, and on a drag sideways across the text, so scrolling back up, pulling
/// the keyboard away or selecting words would close it.
private struct StrayDragKeeper: UIViewRepresentable {
    func makeUIView(context: Context) -> KeeperView { KeeperView() }

    func updateUIView(_ view: KeeperView, context: Context) {}

    final class KeeperView: UIView {
        private let drag = StrayDrag()

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil, drag.view == nil else { return }

            let responders = sequence(first: self as UIResponder, next: \.next)
            let screen = responders.lazy.compactMap { $0 as? UIViewController }.first
            screen?.view.addGestureRecognizer(drag)
        }
    }
}

/// Takes a drag that isn't the swipe back before iOS's own can, and does nothing with it. What is inside the
/// page scrolls and answers as it would without it.
private final class StrayDrag: UIPanGestureRecognizer, UIGestureRecognizerDelegate {
    /// How far in from the page's left edge a swipe back can start over the text.
    private static let edge: CGFloat = 30

    private var startsOverText = false

    init() {
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delegate = self
    }

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        let touched = sequence(first: touch.view, next: { $0?.superview })
        let isOnText = touched.contains { $0 is WKWebView }
        startsOverText = isOnText && touch.location(in: view).x > Self.edge
        return true
    }

    func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        let velocity = velocity(in: view)
        let isDown = velocity.y > abs(velocity.x)
        return isDown || startsOverText
    }

    func gestureRecognizer(
        _ recognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool {
        !closesThePage(other)
    }

    func gestureRecognizer(
        _ recognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer
    ) -> Bool {
        closesThePage(other)
    }

    /// Every pan the page's own content uses is on a view inside it.
    private func closesThePage(_ other: UIGestureRecognizer) -> Bool {
        guard other is UIPanGestureRecognizer, let page = view, let otherView = other.view else { return false }

        let isInsideThePage = otherView !== page && otherView.isDescendant(of: page)
        return !isInsideThePage
    }
}
