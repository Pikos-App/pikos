import Foundation
import PikosSupport
import UniformTypeIdentifiers
import XCTest

final class PageDragItemTests: XCTestCase {
    private let pageId = "3f2504e0-4f89-41d3-9a0c-0305e82c3301"

    func testOffersItsOwnTypeAndPlainText() {
        let provider = PageDragItem.provider(pageId: pageId, title: "Water the plants")

        XCTAssertEqual(
            provider.registeredTypeIdentifiers,
            [PageDragItem.type.identifier, UTType.utf8PlainText.identifier])
        XCTAssertFalse(PageDragItem.type.conforms(to: .text))
    }

    func testOtherAppsGetTheTitleAndALinkBack() async throws {
        let titled = PageDragItem.provider(pageId: pageId, title: "Water the plants")
        let untitled = PageDragItem.provider(pageId: pageId, title: "")

        let titledText = try await text(from: titled)
        let untitledText = try await text(from: untitled)

        XCTAssertEqual(titledText, "Water the plants\npikos://page/\(pageId)")
        XCTAssertEqual(untitledText, "Untitled\npikos://page/\(pageId)")
    }

    func testPikosReadsBackThePageItLifted() async {
        let provider = PageDragItem.provider(pageId: pageId, title: "Water the plants")

        let loaded = await loadedPageId(from: provider)

        XCTAssertEqual(loaded, pageId)
    }

    func testTextFromAnotherAppIsNotAPage() async {
        let loaded = await loadedPageId(from: NSItemProvider(object: pageId as NSString))

        XCTAssertNil(loaded)
    }

    private func loadedPageId(from provider: NSItemProvider) async -> String? {
        await withCheckedContinuation { continuation in
            PageDragItem.loadPageId(from: provider) { continuation.resume(returning: $0) }
        }
    }

    private func text(from provider: NSItemProvider) async throws -> String? {
        try await withCheckedThrowingContinuation { continuation in
            _ = provider.loadObject(ofClass: NSString.self) { object, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume(returning: object as? String)
                }
            }
        }
    }
}
