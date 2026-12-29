import XCTest

@testable import PikosSync

final class UnsentGuardTests: XCTestCase {
    // qa: CLOUD-151:4
    func testChangesOnTheirWayHaveToWait() {
        XCTAssertEqual(UnsentGuard(status: .syncing(), toSend: 1284, isUnderWay: true, needsUpdate: false), .sending(1284))
        XCTAssertEqual(UnsentGuard(status: .upToDate, toSend: 4, isUnderWay: false, needsUpdate: false), .sending(4))
        XCTAssertEqual(UnsentGuard(status: .retrying(after: 30), toSend: 4, isUnderWay: false, needsUpdate: false), .sending(4))
        XCTAssertEqual(
            UnsentGuard(status: .syncing(received: 12), toSend: 0, isUnderWay: true, needsUpdate: false), .sending(0), "a receive")
    }

    func testNothingWaitingIsClearHoweverSyncStands() {
        for status in [SyncStatus.upToDate, .storageFull, .failed("Offline"), nil] {
            XCTAssertEqual(UnsentGuard(status: status, toSend: 0, isUnderWay: false, needsUpdate: false), .clear)
        }
    }

    // qa: CLOUD-152:3
    func testAStuckSyncWarnsInsteadOfHoldingTheActions() {
        for status in [SyncStatus.storageFull, .failed("Offline"), .noAccount, .accountChanged, nil] {
            XCTAssertEqual(UnsentGuard(status: status, toSend: 1284, isUnderWay: false, needsUpdate: false), .stuck(1284))
        }
    }

    func testRecordsICloudRefusedAreStuckUntilANewEditWaitsBesideThem() {
        let refused = SyncStatus.unsent(2, cause: .unbuildable)

        XCTAssertEqual(UnsentGuard(status: refused, toSend: 2, isUnderWay: false, needsUpdate: false), .stuck(2))
        XCTAssertEqual(UnsentGuard(status: refused, toSend: 3, isUnderWay: false, needsUpdate: false), .sending(3))
    }

    func testEditsWaitingForANewerPikosWarnRatherThanAskingToWait() {
        XCTAssertEqual(UnsentGuard(status: .upToDate, toSend: 1, isUnderWay: false, needsUpdate: true), .stuck(1))
        XCTAssertEqual(UnsentGuard(status: .upToDate, toSend: 0, isUnderWay: false, needsUpdate: true), .clear)
    }
}
