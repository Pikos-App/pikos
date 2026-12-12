import XCTest

@testable import PikosSync

@MainActor
final class NotSyncingBannerTests: XCTestCase {
    private let empty = SyncStatusLine.Queue(toSend: 0, needsUpdate: false, lastFetch: nil)

    private func show(_ banner: NotSyncingBanner, _ status: SyncStatus) {
        banner.update(status, line: SyncStatusLine(status: status, queue: empty))
    }

    // qa: CLOUD-145:2
    func testAStoppedSyncShowsItsLineAndActionAndGoesOnceItRecovers() {
        let banner = NotSyncingBanner()

        show(banner, .retrying(after: 30))
        XCTAssertNil(banner.shown)

        show(banner, .accountChanged)
        XCTAssertEqual(banner.shown?.action, .useThisAccount)
        XCTAssertEqual(banner.shown?.text, SyncStatusLine(status: .accountChanged, queue: empty).text)

        show(banner, .upToDate)
        XCTAssertNil(banner.shown)
    }

    // qa: CLOUD-145:2
    func testHiddenStaysHiddenForItsLineAndComesBackForAnotherReason() {
        let banner = NotSyncingBanner()

        show(banner, .storageFull)
        banner.hide()
        show(banner, .syncing())
        show(banner, .storageFull)
        XCTAssertNil(banner.shown)

        show(banner, .failed("The network went away"))
        XCTAssertEqual(banner.shown?.text, "Couldn't sync: The network went away")
    }
}
