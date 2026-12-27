import XCTest

@testable import PikosSupport

final class BreakdownTests: XCTestCase {
    private var container: URL!

    override func setUpWithError() throws {
        container = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: container, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: container)
    }

    private func crash(day: Int) -> Breakdown {
        Breakdown(
            kind: .crash, at: Date(timeIntervalSince1970: 1_800_000_000 + Double(day) * 86_400),
            ranOn: "Pikos 1.0.0 (12) on iOS 27.1, iPhone17,1", reason: "signal 11", frames: ["Pikos +4096"])
    }

    func testTheLastThreeAreKeptNewestFirst() throws {
        try Breakdown.keep([crash(day: 1), crash(day: 2)], in: container)
        try Breakdown.keep([crash(day: 4), crash(day: 3)], in: container)

        XCTAssertEqual(try Breakdown.file.read(in: container), [crash(day: 4), crash(day: 3), crash(day: 2)])
    }

    func testOneHandedOverAtTwoLaunchesIsKeptOnce() throws {
        try Breakdown.keep([crash(day: 1)], in: container)
        try Breakdown.keep([crash(day: 1)], in: container)

        XCTAssertEqual(try Breakdown.file.read(in: container), [crash(day: 1)])
    }

    func testACrashReasonLeavesOutTheTerminationsFreeText() {
        let reason = Breakdown.crashReason(
            exceptionType: 1, exceptionCode: 0, signal: 11,
            termination: "Namespace FRONTBOARD, Code 0x8badf00d <Buy milk and call Sam>",
            exceptionName: "NSRangeException")

        XCTAssertEqual(
            reason, "NSRangeException, exception 1, code 0, signal 11, Namespace FRONTBOARD, Code 0x8badf00d")
    }

    func testATerminationInAnotherShapeIsLeftOut() {
        let reason = Breakdown.crashReason(
            exceptionType: nil, exceptionCode: nil, signal: 6, termination: "Buy milk", exceptionName: nil)

        XCTAssertEqual(reason, "signal 6")
    }

    func testTheFramesAreTheFaultyThreadsAlongItsBusiestBranch() throws {
        let tree = """
            {"callStackPerThread": true, "callStacks": [
              {"threadAttributed": false, "callStackRootFrames": [
                {"binaryName": "libsystem", "offsetIntoBinaryTextSegment": 1}]},
              {"threadAttributed": true, "callStackRootFrames": [
                {"binaryUUID": "70B89F27", "binaryName": "UIKitCore", "offsetIntoBinaryTextSegment": 10,
                 "sampleCount": 20, "address": 74565, "subFrames": [
                   {"binaryName": "Pikos", "offsetIntoBinaryTextSegment": 20, "sampleCount": 3},
                   {"binaryName": "Pikos", "offsetIntoBinaryTextSegment": 30, "sampleCount": 17}]}]}]}
            """

        XCTAssertEqual(try Breakdown.frames(fromCallStackTree: Data(tree.utf8)), ["UIKitCore +10", "Pikos +30"])
    }

    func testALongStackIsCut() throws {
        var frame = #"{"binaryName": "Pikos", "offsetIntoBinaryTextSegment": 1}"#
        for _ in 0..<100 {
            frame = #"{"binaryName": "Pikos", "offsetIntoBinaryTextSegment": 1, "subFrames": [\#(frame)]}"#
        }
        let tree = #"{"callStacks": [{"callStackRootFrames": [\#(frame)]}]}"#

        XCTAssertEqual(try Breakdown.frames(fromCallStackTree: Data(tree.utf8)).count, Breakdown.frameLimit)
    }

    func testAReportNamesEachCrashAndWhereItHappened() {
        let report = BugReport(runningOn: "Pikos 1.0.1 (13) on iOS 27.2, iPhone17,1", breakdowns: [crash(day: 0)])

        XCTAssertTrue(
            report.text.hasSuffix(
                """
                Pikos 1.0.1 (13) on iOS 27.2, iPhone17,1

                Crashed 2027-01-15T08:00:00Z
                Pikos 1.0.0 (12) on iOS 27.1, iPhone17,1
                signal 11
                  Pikos +4096
                """), report.text)
    }

    func testAReportThatCantReadThemDoesntSayThereWereNone() {
        let report = BugReport(runningOn: "Pikos", unreadable: CocoaError(.fileReadCorruptFile))

        XCTAssertTrue(report.text.hasSuffix("couldn't be read, NSCocoaErrorDomain 259"), report.text)
        XCTAssertTrue(BugReport(runningOn: "Pikos", breakdowns: []).text.hasSuffix("none recorded"))
    }

    func testTheEmailHoldsTheWholeReport() throws {
        let report = BugReport(runningOn: "Pikos & more + 1", breakdowns: [crash(day: 0)])
        // URL's own query is nil for a mailto address on macOS 15.
        let email = try XCTUnwrap(URLComponents(url: report.emailURL, resolvingAgainstBaseURL: false))
        let query = try XCTUnwrap(email.percentEncodedQuery)

        XCTAssertFalse(query.contains("+"), "mail apps can read a plus as a space")
        XCTAssertEqual(email.queryItems?.last?.value, report.text)
    }
}
