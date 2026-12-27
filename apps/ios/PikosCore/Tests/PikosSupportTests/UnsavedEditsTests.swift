import PikosCore
import XCTest

@testable import PikosSupport

final class UnsavedEditsTests: XCTestCase {
    private func held(_ unsaved: UnsavedEdits) -> [PageEdit] { unsaved.entries.map(\.edit) }

    func testANewerTitleHeldOrSavedReplacesTheOneHeldBefore() {
        var unsaved = UnsavedEdits()
        unsaved.hold(PageEdit(title: "Lisbon"), for: "p1")
        unsaved.hold(PageEdit(title: "Porto"), for: "p1")
        XCTAssertEqual(held(unsaved), [PageEdit(title: "Porto")])

        unsaved.saved(PageEdit(title: "Faro"), for: "p1")
        XCTAssertEqual(held(unsaved), [])
    }

    func testBodiesAreAllHeldAndAnotherPagesOrFieldsSaveLeavesThem() {
        var unsaved = UnsavedEdits()
        let first = PageEdit(content: "A1", baseContent: "A")
        let second = PageEdit(content: "A2", baseContent: "A")
        unsaved.hold(first, for: "p1")
        unsaved.hold(second, for: "p1")
        unsaved.hold(PageEdit(subtitle: "Five days"), for: "p1")

        unsaved.saved(PageEdit(title: "Lisbon"), for: "p1")
        unsaved.saved(PageEdit(subtitle: "Six days"), for: "p2")

        XCTAssertEqual(held(unsaved), [first, second, PageEdit(subtitle: "Five days")])
    }

    func testANewerSubtitleLeavesTheBodyHeldWithTheOlderOne() {
        var unsaved = UnsavedEdits()
        unsaved.hold(PageEdit(subtitle: "Five days", content: "A1", baseContent: "A"), for: "p1")

        unsaved.saved(PageEdit(subtitle: "Six days"), for: "p1")

        XCTAssertEqual(held(unsaved), [PageEdit(content: "A1", baseContent: "A")])
    }
}
