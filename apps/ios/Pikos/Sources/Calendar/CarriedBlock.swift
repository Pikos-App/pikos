import OSLog
import PikosSupport
import SwiftUI
import UIKit

/// A block held on the calendar, from the hold taking to the finger lifting. Points are in the
/// grid's own space, so scrolling under the finger doesn't move them.
struct BlockCarry: Equatable {
    let page: PageFacts
    /// The block's own view, since a repeating page has one a day.
    let block: String
    /// From the top of a timed block down to the finger. Nil for a bar or the rest of an overnight
    /// block, whose top isn't the time it starts: those take the time under the finger.
    let grab: CGFloat?
    let start: CGPoint
    var now: CGPoint
    var hasMoved = false

    /// How far a finger resting on a block wanders without meaning to carry it.
    private static let wander: CGFloat = 8

    mutating func follow(to point: CGPoint) {
        now = point
        if hypot(point.x - start.x, point.y - start.y) > Self.wander { hasMoved = true }
    }
}

/// Holding a block lifts it at once and it follows the finger in any direction; let go without
/// moving, its menu opens. The system's menu and drag on one view can't do that: once the menu is
/// open it keeps the finger, and a carry towards it picks an item instead.
///
/// The system's pair stays where it's needed: on iOS 17, which can't follow a held finger here; on a
/// block that can't be carried; and beside the list or the sidebar, since only the system's drag
/// can be dropped on those.
struct HeldBlock: ViewModifier {
    let page: PageFacts
    let block: String
    let canLift: Bool
    /// How far down the block a point in the grid's space is, or nil where that says nothing.
    let grab: (CGPoint) -> CGFloat?
    @Binding var carry: BlockCarry?
    @Binding var actions: PageActionState
    let onLetGo: (BlockCarry) -> Void

    /// A new one each time the menu is asked for, which is what opens it.
    @State private var menu: UUID?
    @Environment(\.shellLayout) private var shellLayout
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        if #available(iOS 18, *), canLift, shellLayout == .single {
            held(content)
        } else {
            content
                .contextMenu { PageActionsMenu(page: page, state: $actions) }
                .modifier(LiftableBlock(page: canLift ? page : nil))
        }
    }

    @available(iOS 18, *)
    private func held(_ content: Content) -> some View {
        let isHeld = carry?.block == block
        let hasLeft = isHeld && carry?.hasMoved == true

        return content
            .opacity(hasLeft ? 0.4 : 1)
            .scaleEffect(isHeld && !hasLeft && !reduceMotion ? 1.04 : 1)
            .shadow(color: .black.opacity(isHeld && !hasLeft ? 0.2 : 0), radius: 8, y: 3)
            .animation(reduceMotion ? nil : .pkQuick, value: isHeld)
            .background {
                if let menu {
                    OpenedMenu { PageActionsMenu(page: page, state: $actions) }
                        .id(menu)
                }
            }
            .gesture(
                HoldAndDrag(
                    space: CalendarGrid.space,
                    onChange: { start, now in follow(from: start, to: now) },
                    onEnd: { start, now in
                        follow(from: start, to: now)
                        letGo()
                    },
                    onCancel: { carry = nil }))
            // A sync can take the block away under the finger, and then the hold never ends.
            .onDisappear { if carry?.block == block { carry = nil } }
    }

    private func follow(from start: CGPoint, to now: CGPoint) {
        var next =
            carry ?? BlockCarry(page: page, block: block, grab: grab(start), start: start, now: start)
        next.follow(to: now)
        if carry != next { carry = next }
    }

    private func letGo() {
        guard let held = carry else { return }

        carry = nil
        if held.hasMoved {
            onLetGo(held)
        } else {
            menu = UUID()
        }
    }
}

/// A menu that opens as it appears, from the bounds it is given. SwiftUI opens a menu only under a
/// finger, but the button it draws one with opens from code.
@available(iOS 18, *)
private struct OpenedMenu<Items: View>: View {
    @ViewBuilder let items: Items

    @Environment(WorkspaceStore.self) private var store

    var body: some View {
        Menu {
            items
        } label: {
            Color.clear.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(MenuOpener(onMissing: sayItIsMissing))
        .accessibilityHidden(true)
    }

    private func sayItIsMissing() {
        store.failure = FailureNotice(
            title: String(localized: "Couldn’t open the menu"),
            message: String(localized: "Tap the page to open it. Everything in the menu can be done from there."))
    }
}

@available(iOS 18, *)
private struct MenuOpener: UIViewRepresentable {
    let onMissing: () -> Void

    func makeUIView(context: Context) -> OpenerView {
        let view = OpenerView()
        view.onMissing = onMissing
        return view
    }

    func updateUIView(_ view: OpenerView, context: Context) {}

    final class OpenerView: UIView {
        private static let log = Logger(subsystem: "app.pikos", category: "calendar")

        var onMissing: () -> Void = {}
        /// It joins the window again each time a page opened over the calendar closes.
        private var hasOpened = false

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil, !hasOpened else { return }

            hasOpened = true
            DispatchQueue.main.async { [weak self] in self?.open() }
        }

        private func open() {
            let frame = convert(bounds, to: nil)
            let ancestors = sequence(first: self as UIView, next: \.superview)
            guard let button = ancestors.lazy.compactMap({ Self.menuButton(in: $0, at: frame) }).first else {
                Self.log.fault("a held block's menu has no button to open from")
                onMissing()
                return
            }

            button.performPrimaryAction()
        }

        private static func menuButton(in view: UIView, at frame: CGRect) -> UIButton? {
            if let button = view as? UIButton {
                let isThisMenu = button.convert(button.bounds, to: nil).insetBy(dx: -2, dy: -2).contains(frame)
                return isThisMenu ? button : nil
            }

            return view.subviews.lazy.compactMap { menuButton(in: $0, at: frame) }.first
        }
    }
}

/// Holding a block opens its menu; moving the finger instead carries it, as a list row is carried.
/// A nil page is a block that stays where it is.
private struct LiftableBlock: ViewModifier {
    let page: PageFacts?

    @Environment(PageDragSession.self) private var drag

    func body(content: Content) -> some View {
        if let page {
            content.onDrag {
                drag.itemProvider(for: page)
            } preview: {
                PageDragPreview(title: page.title, status: page.pageStatus)
            }
        } else {
            content
        }
    }
}
