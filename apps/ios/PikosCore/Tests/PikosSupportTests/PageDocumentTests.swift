import Foundation
import XCTest

@testable import PikosSupport

final class PageDocumentTests: XCTestCase {
    private let empty = #"{"type":"doc","content":[{"type":"paragraph"}]}"#
    private let note = #"{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Pack the charger"}]}]}"#
    private let list = #"{"type":"doc","content":[{"type":"taskList","content":[{"type":"taskItem","attrs":{"checked":false}}]}]}"#

    func testADocumentOfEmptyParagraphsIsBlank() {
        XCTAssertTrue(PageDocument.isBlank(empty))
        XCTAssertTrue(PageDocument.isBlank(#"{"type":"doc","content":[]}"#))
    }

    func testTextOrAnyOtherBlockIsNotBlank() {
        XCTAssertFalse(PageDocument.isBlank(note))
        XCTAssertFalse(PageDocument.isBlank(list))
    }

    func testABodyThatDoesNotParseIsNotBlank() {
        XCTAssertFalse(PageDocument.isBlank("not json"))
    }

    func testAppendingPutsTheAddedBlocksAfterTheBase() throws {
        let joined = try XCTUnwrap(PageDocument.appending(list, to: note))

        XCTAssertEqual(try topLevelTypes(joined), ["paragraph", "taskList"])
    }

    func testAppendingToABlankBaseDropsItsEmptyParagraph() throws {
        let joined = try XCTUnwrap(PageDocument.appending(list, to: empty))

        XCTAssertEqual(try topLevelTypes(joined), ["taskList"])
    }

    func testAppendingRefusesABodyThatDoesNotParse() {
        XCTAssertNil(PageDocument.appending("not json", to: note))
        XCTAssertNil(PageDocument.appending(note, to: "not json"))
    }

    private func topLevelTypes(_ json: String) throws -> [String] {
        let root = try XCTUnwrap(
            try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        let blocks = try XCTUnwrap(root["content"] as? [[String: Any]])
        return blocks.compactMap { $0["type"] as? String }
    }
}
