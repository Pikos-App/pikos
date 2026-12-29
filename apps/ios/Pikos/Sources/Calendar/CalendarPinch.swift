import Observation
import PikosSupport
import SwiftUI

/// A span and the day it is anchored on.
struct AnchoredSpan: Equatable {
    let span: CalendarSpan
    let anchor: Date
}

/// Two fingers on the calendar taking it from one span to the next, one step a pinch. Both spans are
/// drawn until it settles.
struct CalendarPinch {
    let id = UUID()
    let from: AnchoredSpan
    let to: AnchoredSpan
    let toDays: [String]
    let toFewerDays: Bool
    /// The day under the fingers when they set off, as `YYYY-MM-DD`.
    let day: String
    let finger: CGPoint
    /// Where midnight was drawn on the grid left behind, so the next opens on the same hours. Nil from
    /// Month, which has none.
    let midnight: CGFloat?
    /// Let go far enough that `to` is now the calendar's own span.
    var hasLanded = false
    var isSettling = false

    /// How far fingers have to spread or close before it counts, so a two-finger scroll isn't one. This and
    /// the two below are in doublings of the distance between them.
    static let slack = 0.12
    private static let wholeStep = 1.0
    private static let farEnough = 0.4

    /// How far along a pinch is, 0 to 1, from how much the fingers have spread.
    func progress(at magnification: CGFloat) -> Double {
        let travelled = Self.travel(magnification) * (toFewerDays ? 1 : -1)
        return min(max(0, (travelled - Self.slack) / (Self.wholeStep - Self.slack)), 1)
    }

    static func travel(_ magnification: CGFloat) -> Double {
        log2(max(Double(magnification), 0.01))
    }

    /// Whether letting go here goes to the next span, counting where a quick pinch was heading.
    static func lands(_ value: MagnifyGesture.Value, toFewerDays: Bool) -> Bool {
        let heading = travel(value.magnification + value.velocity * 0.15)
        return heading * (toFewerDays ? 1 : -1) > farEnough
    }
}

/// How far the pinch has gone and what it measures against. Apart from the calendar's own state because
/// only the zoom below may read `progress`: a grid laid out again for every movement of a finger stutters.
@MainActor
@Observable
final class PinchZoom {
    var progress = 0.0
    var size: CGSize = .zero
    /// The month's weeks, in the layer's space.
    var weeks: CGRect = .zero
    /// Where each layer draws midnight, in its own space.
    @ObservationIgnored var midnights: [Int: CGFloat] = [:]
    @ObservationIgnored var lastMoved = Date.distantPast

    /// The fingers of a pinch lift one at a time, and the last one up can read as a tap or a swipe.
    var hasJustPinched: Bool { Date().timeIntervalSince(lastMoved) < 0.5 }

    /// Which of `days` is at a point, and how far across the hours' columns the point is.
    func day(at point: CGPoint, in span: CalendarSpan, days: [String]) -> String? {
        guard span == .month else {
            let column = Int(fractionAcross(point) * Double(days.count))
            return days.isEmpty ? nil : days[min(column, days.count - 1)]
        }
        guard weeks.width > 0, weeks.height > 0, !days.isEmpty else { return nil }

        let rows = days.count / 7
        let column = Int((point.x - weeks.minX) / weeks.width * 7)
        let row = Int((point.y - weeks.minY) / weeks.height * CGFloat(rows))
        return days[min(max(0, row), rows - 1) * 7 + min(max(0, column), 6)]
    }

    func fractionAcross(_ point: CGPoint) -> Double {
        let width = max(size.width - CalendarGrid.gutterWidth, 1)
        return min(max(0, (point.x - CalendarGrid.gutterWidth) / width), 1)
    }

    /// Where a span draws a day: under the finger where it can, else the middle of the day's column or cell.
    fileprivate func place(of day: String, in span: CalendarSpan, days: [String], finger: CGPoint) -> CGPoint {
        guard let index = days.firstIndex(of: day) else { return finger }

        if span == .month {
            let cell = CGSize(width: weeks.width / 7, height: weeks.height / CGFloat(max(days.count / 7, 1)))
            return CGPoint(
                x: weeks.minX + (CGFloat(index % 7) + 0.5) * cell.width,
                y: weeks.minY + (CGFloat(index / 7) + 0.5) * cell.height)
        }

        let width = columnWidth(in: span)
        let left = CalendarGrid.gutterWidth + width * CGFloat(index)
        let isUnderFinger = self.day(at: finger, in: span, days: days) == day
        return CGPoint(x: isUnderFinger ? finger.x : left + width / 2, y: finger.y)
    }

    fileprivate func columnWidth(in span: CalendarSpan) -> CGFloat {
        let gutter = span == .month ? 0 : CalendarGrid.gutterWidth
        return max(size.width - gutter, 1) / CGFloat(span.columns)
    }
}

/// One span's place in a pinch: both grow or shrink about the day under the fingers by the ratio of their
/// columns, and the one with fewer days, on top, fades. The other never shrinks below its own size, so
/// nothing shows through at the edges.
struct PinchedLayer: ViewModifier {
    /// A layer's own space: what is measured in it ignores the zoom.
    /// Computed for the same reason as `CalendarGrid.space`.
    nonisolated static var space: NamedCoordinateSpace { .named("Calendar layer") }

    let pinch: CalendarPinch?
    let shown: AnchoredSpan
    let zoom: PinchZoom

    func body(content: Content) -> some View {
        let place = pinch.map(placement) ?? Placement()
        content
            .coordinateSpace(Self.space)
            .scaleEffect(place.scale, anchor: .topLeading)
            .offset(place.offset)
            .opacity(place.opacity)
            .zIndex(place.isOnTop ? 1 : 0)
    }

    private struct Placement {
        var scale: CGFloat = 1
        var offset: CGSize = .zero
        var opacity = 1.0
        var isOnTop = false
    }

    private func placement(in pinch: CalendarPinch) -> Placement {
        let progress = zoom.progress
        let isArriving = shown == pinch.to
        let growth = zoom.columnWidth(in: pinch.to.span) / zoom.columnWidth(in: pinch.from.span)
        let scale = pow(growth, isArriving ? progress - 1 : progress)

        let landing = zoom.place(of: pinch.day, in: pinch.to.span, days: pinch.toDays, finger: pinch.finger)
        let day = isArriving ? landing : pinch.finger
        let held = CGPoint(
            x: pinch.finger.x + (landing.x - pinch.finger.x) * progress,
            y: pinch.finger.y + (landing.y - pinch.finger.y) * progress)

        let isOnTop = isArriving == pinch.toFewerDays
        let presence = pinch.toFewerDays ? progress : 1 - progress

        return Placement(
            scale: scale,
            offset: CGSize(width: held.x - day.x * scale, height: held.y - day.y * scale),
            opacity: isOnTop ? Self.fade(presence) : 1,
            isOnTop: isOnTop)
    }

    /// Clear by the time the top layer is small, and solid a little before it is full size.
    private static func fade(_ presence: Double) -> Double {
        let ramp = min(max(0, (presence - 0.35) / 0.5), 1)
        return ramp * ramp * (3 - 2 * ramp)
    }
}

/// Keeps a zoomed layer off the header and the pane beside the calendar, and leaves the hours running on
/// under the home indicator.
struct CalendarBounds: Shape {
    func path(in rect: CGRect) -> Path {
        Path(CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: rect.height + 100))
    }
}
