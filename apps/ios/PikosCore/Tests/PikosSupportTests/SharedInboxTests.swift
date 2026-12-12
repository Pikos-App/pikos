import XCTest

@testable import PikosSupport

final class SharedInboxTests: XCTestCase {
    private var container: URL!
    private let item = SharedItem(title: "Bread", link: URL(string: "https://example.com"), text: "Flour")

    override func setUpWithError() throws {
        container = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: container, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: container)
    }

    func testNothingWaitsBeforeTheFirstShare() throws {
        XCTAssertEqual(try SharedInbox.waiting(in: container), [])
        XCTAssertNoThrow(try SharedInbox.clear(in: container))
    }

    func testItemsComeBackInTheOrderTheyWereSharedAndGoOnceRemoved() throws {
        let later = SharedItem(title: "Later", link: nil, text: "")
        try SharedInbox.save(later, at: Date(timeIntervalSince1970: 1_800_000_060), in: container)
        try SharedInbox.save(item, at: Date(timeIntervalSince1970: 1_800_000_000), in: container)

        let files = try SharedInbox.waiting(in: container)
        XCTAssertEqual(try files.map(SharedInbox.read), [item, later])

        try SharedInbox.remove(files[0])
        XCTAssertEqual(try SharedInbox.waiting(in: container).map(SharedInbox.read), [later])
    }

    func testClearingLeavesNothingWaiting() throws {
        try SharedInbox.save(item, in: container)

        try SharedInbox.clear(in: container)

        XCTAssertEqual(try SharedInbox.waiting(in: container), [])
    }
}
