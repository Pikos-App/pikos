import XCTest

/// One finger held down along several stops, for a drag that has to wait somewhere on the way.
///
/// `press(forDuration:thenDragTo:)` goes in one straight line, so it can't carry a page onto a
/// spring-loaded button, wait for it to open, and then carry on to what opened. This drives XCTest's
/// own event synthesizer, the private one behind every public gesture, through the Objective-C
/// runtime, so a change to it fails here, loudly, rather than in a test's assertions.
@MainActor
struct TouchPath {
    struct Stop {
        let point: CGPoint
        /// How long the finger rests here before moving on to the next stop.
        let hold: TimeInterval
    }

    /// Seconds to travel between two stops.
    static let travel: TimeInterval = 0.4

    let stops: [Stop]
    /// When the finger lands, after the first one of several.
    var startsAt: TimeInterval = 0

    /// Taps at each place in turn, `gap` apart, sooner than XCTest's own taps can follow one another.
    static func tap(_ points: [CGPoint], gap: TimeInterval, file: StaticString = #filePath, line: UInt = #line) {
        let taps = points.enumerated().map { index, point in
            TouchPath(stops: [.init(point: point, hold: 0.01)], startsAt: Double(index) * gap)
        }
        perform(taps, file: file, line: line)
    }

    /// `whileDown` runs once the touch has started, for something only on screen while the finger is.
    func perform(whileDown: () -> Void = {}, file: StaticString = #filePath, line: UInt = #line) {
        Self.perform([self], whileDown: whileDown, file: file, line: line)
    }

    /// Several fingers, each down from its own start.
    static func perform(
        _ fingers: [TouchPath], whileDown: () -> Void = {}, file: StaticString = #filePath, line: UInt = #line
    ) {
        guard let pathClass = NSClassFromString("XCPointerEventPath") as? NSObject.Type,
            let recordClass = NSClassFromString("XCSynthesizedEventRecord") as? NSObject.Type
        else {
            XCTFail("XCTest no longer has its event synthesizer", file: file, line: line)
            return
        }

        typealias InitRecord = @convention(c) (AnyObject, Selector, NSString, Int) -> AnyObject
        let initRecord = NSSelectorFromString("initWithName:interfaceOrientation:")
        let record = unsafeBitCast(recordClass.instanceMethod(for: initRecord), to: InitRecord.self)(
            allocate(recordClass), initRecord, "touch path" as NSString, UIInterfaceOrientation.portrait.rawValue)
        var length: TimeInterval = 0
        for finger in fingers {
            guard let (path, end) = finger.eventPath(of: pathClass) else { continue }
            _ = record.perform(NSSelectorFromString("addPointerEventPath:"), with: path)
            length = max(length, end)
        }

        guard let synthesizer = XCUIDevice.shared.value(forKey: "eventSynthesizer") as? NSObject else {
            XCTFail("XCTest no longer has its event synthesizer", file: file, line: line)
            return
        }
        let done = XCTestExpectation(description: "the touch path played")
        let completion: @convention(block) (Bool, NSError?) -> Void = { _, _ in done.fulfill() }
        _ = synthesizer.perform(
            NSSelectorFromString("synthesizeEvent:completion:"), with: record,
            with: unsafeBitCast(completion, to: AnyObject.self))
        whileDown()
        XCTWaiter().wait(for: [done], timeout: length + 10)
    }

    /// The finger's path as the synthesizer takes it, and when it lifts.
    private func eventPath(of pathClass: NSObject.Type) -> (AnyObject, TimeInterval)? {
        guard let first = stops.first else { return nil }

        typealias InitTouch = @convention(c) (AnyObject, Selector, CGPoint, Double) -> AnyObject
        typealias MoveTouch = @convention(c) (AnyObject, Selector, CGPoint, Double) -> Void
        typealias LiftTouch = @convention(c) (AnyObject, Selector, Double) -> Void

        let initTouch = NSSelectorFromString("initForTouchAtPoint:offset:")
        let path = unsafeBitCast(pathClass.instanceMethod(for: initTouch), to: InitTouch.self)(
            Self.allocate(pathClass), initTouch, first.point, startsAt)

        let moveTouch = NSSelectorFromString("moveToPoint:atOffset:")
        let move = unsafeBitCast(pathClass.instanceMethod(for: moveTouch), to: MoveTouch.self)
        var offset = startsAt + first.hold
        move(path, moveTouch, first.point, offset)
        for stop in stops.dropFirst() {
            offset += Self.travel
            move(path, moveTouch, stop.point, offset)
            offset += stop.hold
            move(path, moveTouch, stop.point, offset)
        }
        let liftTouch = NSSelectorFromString("liftUpAtOffset:")
        unsafeBitCast(pathClass.instanceMethod(for: liftTouch), to: LiftTouch.self)(path, liftTouch, offset + 0.05)

        return (path, offset + 0.05)
    }

    private static func allocate(_ type: NSObject.Type) -> AnyObject {
        (type as AnyObject).perform(NSSelectorFromString("alloc")).takeUnretainedValue()
    }
}

/// Two fingers one above the other, moved to each distance `apart` in turn around a point that stays put.
@MainActor
struct TwoFingers {
    let center: CGPoint
    let apart: [CGFloat]

    func perform(file: StaticString = #filePath, line: UInt = #line) {
        let fingers = [-0.5, 0.5].map { side in
            TouchPath(stops: apart.map { .init(point: CGPoint(x: center.x, y: center.y + side * $0), hold: 0.05) })
        }
        TouchPath.perform(fingers, file: file, line: line)
    }
}
