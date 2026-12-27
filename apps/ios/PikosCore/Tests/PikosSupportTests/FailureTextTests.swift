import PikosCore
import XCTest

@testable import PikosSupport

final class FailureTextTests: XCTestCase {
    private let databaseFailure = WorkspaceError.Database(
        message: "Your workspace was busy with another change. Try again.", cause: "Db/database code=5",
        detail: "db error: database is locked")

    func testAWorkspaceFailureSaysWhatWasBeingDoneAndTheMessageItCarried() {
        let notice = FailureNotice(doing: "save the page", error: databaseFailure)

        XCTAssertEqual(notice.title, "Couldn't save the page")
        XCTAssertEqual(notice.message, "Your workspace was busy with another change. Try again.")
    }

    func testTheDatabasesOwnTextReachesTheLogAndNotThePerson() {
        XCTAssertFalse(FailureText.message(databaseFailure).contains("db error"))
        XCTAssertEqual(FailureText.detail(databaseFailure), "db error: database is locked")
        XCTAssertEqual(FailureText.kind(databaseFailure), "WorkspaceError.Database Db/database code=5")
    }

    func testAMalformedCallTellsThePersonWhatToDoAndLogsWhatWasMalformed() {
        let error = WorkspaceError.InvalidInput(message: "not a cursor this list gave out")

        XCTAssertFalse(FailureText.message(error).contains("cursor"))
        XCTAssertEqual(FailureText.detail(error), "not a cursor this list gave out")
    }

    func testNoWorkspaceFailureShowsTheSwiftTypeOrCaseName() {
        let errors: [WorkspaceError] = [
            .Open(message: "a", cause: "Io/NotFound", detail: "io: a"),
            .Damaged(message: "a", cause: "Corrupt", detail: "corrupt: a"), .NotFound(entity: "page", id: "p1"), databaseFailure, .ReadOnly,
            .InvalidInput(message: "c"), .Refused(message: "d"), .Network(message: "e", detail: "e"),
            .MadeByAnotherBuild(message: "f"), .TooNew,
        ]

        for error in errors {
            let message = FailureText.message(error)
            XCTAssertFalse(message.contains("WorkspaceError"), message)
            XCTAssertFalse(message.contains(error.kind + "("), message)
        }
        XCTAssertEqual(FailureText.message(WorkspaceError.NotFound(entity: "page", id: "p1")), "That page no longer exists.")
    }

    func testTheLogKindNamesTheCaseAndLeavesTheMessageOut() {
        XCTAssertEqual(FailureText.kind(WorkspaceError.Refused(message: "the tag Therapy")), "WorkspaceError.Refused")
        XCTAssertEqual(FailureText.kind(CocoaError(.fileWriteOutOfSpace)), "NSCocoaErrorDomain 640")
    }

    func testAnyOtherErrorKeepsTheSystemsMessage() {
        let error = CocoaError(.fileWriteOutOfSpace)

        XCTAssertEqual(FailureText.message(error), error.localizedDescription)
    }
}
