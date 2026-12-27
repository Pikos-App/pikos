import XCTest

@testable import PikosSupport

final class LeftOffTests: XCTestCase {
    private var container: URL!
    private let leftAt = Date(timeIntervalSince1970: 1_800_000_000)

    override func setUpWithError() throws {
        container = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: container, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: container)
    }

    func testThePlaceIsKeptUntilCleared() throws {
        XCTAssertNil(try LeftOff.file.read(in: container))
        let place = LeftOff(
            pageId: "page-1", view: .folder(id: "folder-1"), pane: "week", span: "threeDays", leftAt: leftAt)

        try LeftOff.file.save(place, in: container)
        XCTAssertEqual(try LeftOff.file.read(in: container), place)

        try LeftOff.file.clear(in: container)
        XCTAssertNil(try LeftOff.file.read(in: container))
    }

    func testThePlaceIsRecentForFourHoursAfterLeaving() {
        let place = LeftOff(pageId: "page-1", view: .today, pane: "list", span: nil, leftAt: leftAt)
        let fourHours: TimeInterval = 4 * 60 * 60

        XCTAssertTrue(place.isRecent(now: leftAt.addingTimeInterval(fourHours - 1)))
        XCTAssertFalse(place.isRecent(now: leftAt.addingTimeInterval(fourHours)))
    }

    // qa: IOS-233:5
    func testAPlaceLeftUnderAClockSinceSetBackIsNotRecent() {
        let place = LeftOff(pageId: "page-1", view: .today, pane: "list", span: nil, leftAt: leftAt)

        XCTAssertFalse(place.isRecent(now: leftAt.addingTimeInterval(-30 * 24 * 60 * 60)))
    }
}
