import XCTest

@testable import PikosSupport

final class SharedItemTests: XCTestCase {
    private let link = URL(string: "https://example.com/bread?a=1&b=2")!

    func testAWebPageIsTitledByItsCaptionAndKeepsItsLink() {
        let item = SharedItem(link: link, texts: [], caption: "How to bake bread")

        XCTAssertEqual(item, SharedItem(title: "How to bake bread", link: link, text: ""))
    }

    func testALinkWithNoWordsIsTitledByItsSite() {
        let item = SharedItem(link: link, texts: [link.absoluteString], caption: nil)

        XCTAssertEqual(item, SharedItem(title: "example.com", link: link, text: ""))
    }

    func testASelectionSentTwiceIsKeptOnce() {
        let selection = "Flour\nWater\n\nSalt"
        let item = SharedItem(link: nil, texts: [selection], caption: selection)

        XCTAssertEqual(item, SharedItem(title: "Flour", link: nil, text: "Water\n\nSalt"))
    }

    func testAPageTitleAndASelectionFromItAreBothKept() {
        let item = SharedItem(link: link, texts: ["Knead for ten minutes."], caption: "How to bake bread")

        XCTAssertEqual(item, SharedItem(title: "How to bake bread", link: link, text: "Knead for ten minutes."))
    }

    func testALongParagraphOpensTheTitleAndStaysWholeInTheBody() {
        let paragraph = String(repeating: "knead the dough ", count: 20).trimmingCharacters(in: .whitespaces)
        let item = SharedItem(link: nil, texts: [paragraph], caption: nil)

        XCTAssertEqual(item.text, paragraph)
        XCTAssertTrue(item.title.hasSuffix("the…") || item.title.hasSuffix("knead…") || item.title.hasSuffix("dough…"))
        XCTAssertLessThanOrEqual(item.title.count, SharedItem.longestTitle + 1)
    }

    func testOnlyBlankSpaceIsEmpty() {
        XCTAssertTrue(SharedItem(link: nil, texts: [" \n "], caption: nil).isEmpty)
        XCTAssertFalse(SharedItem(link: link, texts: [], caption: nil).isEmpty)
    }

    func testTheBodyIsTheLinkThenAParagraphForEachLine() throws {
        let item = SharedItem(title: "Bread", link: link, text: "Flour\n\nWater \"cold\"")
        let data = try XCTUnwrap(item.document?.data(using: .utf8))
        let document = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? NSDictionary)

        XCTAssertEqual(
            document,
            [
                "type": "doc",
                "content": [
                    [
                        "type": "paragraph",
                        "content": [
                            [
                                "type": "text", "text": link.absoluteString,
                                "marks": [["type": "link", "attrs": ["href": link.absoluteString]]],
                            ]
                        ],
                    ],
                    ["type": "paragraph", "content": [["type": "text", "text": "Flour"]]],
                    ["type": "paragraph", "content": [["type": "text", "text": "Water \"cold\""]]],
                ],
            ])
    }

    func testATitleAloneHasNoBody() {
        XCTAssertNil(SharedItem(title: "Bread", link: nil, text: "").document)
    }
}
