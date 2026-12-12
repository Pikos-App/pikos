import PikosCore
import PikosSupport
import XCTest

final class SearchTokenTests: XCTestCase {
    private var path: String!

    override func setUpWithError() throws {
        path = FileManager.default.temporaryDirectory
            .appendingPathComponent("pikos-\(UUID().uuidString).db")
            .path
    }

    override func tearDownWithError() throws {
        for suffix in ["", "-wal", "-shm"] {
            try? FileManager.default.removeItem(atPath: path + suffix)
        }
    }

    // qa: IOS-139
    func testTypingNextOffersNextSevenDaysWhichFindsAPageSixDaysOutAndNotOneEightDaysOut() async throws {
        let workspace = try await Workspace.open(path: path)
        for (title, offset) in [("Renew the visa", 6), ("Post the parcel", 8)] {
            let day = try XCTUnwrap(Calendar.current.date(byAdding: .day, value: offset, to: Date()))
            _ = try await workspace.createPage(page: NewPage(title: title, scheduledStart: DayLabel.today(now: day)))
        }

        let offered = SearchToken.completions(for: "next", from: SearchToken.fixed, without: [])
        XCTAssertEqual(offered.map(\.label), ["Next 7 days"])

        let found = try await workspace.search(
            query: try XCTUnwrap(offered.first).query, includeCompleted: false, limit: 20)
        XCTAssertEqual(found.hits.map(\.title), ["Renew the visa"])
    }
}
