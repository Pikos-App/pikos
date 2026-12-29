import PikosCore
import XCTest

@testable import PikosSupport

final class PageLinkTargetTests: XCTestCase {
    func testOffersPagesMatchedByTitleAndNeverTheOpenOne() {
        let hits = [
            hit("body", matched: "content"), hit("open", matched: "title"), hit("title", matched: "title"),
            hit("subtitle", matched: "subtitle"), hit("both", matched: "both"),
        ]

        XCTAssertEqual(PageLinkTarget.linkable(hits, from: "open").map(\.pageId), ["title", "both"])
    }

    func testOffersEightAtMost() {
        let hits = (1...20).map { hit("p\($0)", matched: "title") }

        XCTAssertEqual(PageLinkTarget.linkable(hits, from: nil).map(\.pageId), (1...8).map { "p\($0)" })
    }

    func testDetailLeavesOutWhatIsNotSet() {
        let target = PageLinkTarget(id: "p", title: "Weekly review", detail: ["Work", nil, "High", ""])

        XCTAssertEqual(target.detail, "Work · High")
    }

    private func hit(_ id: String, matched: String) -> SearchHit {
        SearchHit(
            pageId: id, title: id, excerpt: "", matchSource: matched, status: "not_started", subtitle: nil,
            scheduledStart: nil, scheduledEnd: nil, folderId: nil, priority: 0, tags: [], contentPreview: "",
            isRecurring: false, scheduleLocked: false)
    }
}
