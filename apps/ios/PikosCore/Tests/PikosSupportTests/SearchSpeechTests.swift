import PikosSupport
import XCTest

final class SearchSpeechTests: XCTestCase {
    func testASearchThatFindsNothingSaysItLookedAtOpenPages() {
        XCTAssertEqual(
            SearchSpeech.sentence(for: "lease", count: 0, onlyClosest: false), "No open pages found for “lease”.")
    }

    func testAFullAnswerIsCounted() {
        XCTAssertEqual(SearchSpeech.sentence(for: "lease", count: 1, onlyClosest: false), "Found 1 page.")
        XCTAssertEqual(SearchSpeech.sentence(for: "lease", count: 3, onlyClosest: false), "Found 3 pages.")
    }

    func testACutShortAnswerIsNotGivenAsTheWholeCount() {
        XCTAssertEqual(
            SearchSpeech.sentence(for: "lease", count: 20, onlyClosest: true),
            "Only the closest matches are shown. Add a word to find others.")
    }
}
