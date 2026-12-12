import XCTest

@testable import PikosSupport

final class LinkTextTests: XCTestCase {
    func testALinkIsNamedByItsSchemeAndFirstSegmentAndNothingAfter() throws {
        let shapes = try [
            "pikos://quick-ad?text=call%20the%20clinic": "pikos://quick-ad",
            "pikos://page/not-an-id?focus=1": "pikos://page",
            "pikos:///folder/not-an-id": "pikos://folder",
            "pikos://": "pikos://",
        ].map { link, shape in (LinkText.shape(try XCTUnwrap(URL(string: link))), shape) }

        for (named, expected) in shapes { XCTAssertEqual(named, expected) }
    }
}
