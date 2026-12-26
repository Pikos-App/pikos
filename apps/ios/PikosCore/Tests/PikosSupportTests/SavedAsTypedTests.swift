import PikosSupport
import XCTest

final class SavedAsTypedTests: XCTestCase {
    func testAnUntouchedFieldTakesARenameFromElsewhereAndHasNothingToSave() {
        var title = SavedAsTyped("Trip notes")
        title.reread("Lisbon notes", isEditing: true)

        XCTAssertEqual(title.typed, "Lisbon notes")
        XCTAssertFalse(title.hasUnsavedTyping)
    }

    func testUnsavedTypingOutlivesARenameFromElsewhere() {
        var title = SavedAsTyped("Trip notes")
        title.typed = "Trip notes for May"
        title.reread("Lisbon notes", isEditing: true)

        XCTAssertEqual(title.typed, "Trip notes for May")
        XCTAssertTrue(title.hasUnsavedTyping)
    }

    func testReadingItsOwnSaveBackKeepsTheSpaceBeforeTheNextWord() {
        var title = SavedAsTyped("Trip")
        title.typed = "Trip notes "
        title.startSaving("Trip notes")
        title.finishSaving("Trip notes", succeeded: true)
        title.reread("Trip notes", isEditing: true)

        XCTAssertEqual(title.typed, "Trip notes ")
        XCTAssertFalse(title.hasUnsavedTyping)
    }

    func testWordsOnTheirWayOutAreNotSavedTwice() {
        var title = SavedAsTyped("Trip")
        title.typed = "Trip notes"
        title.startSaving("Trip notes")

        XCTAssertFalse(title.hasUnsavedTyping)
    }

    func testAFailedSaveLeavesTheWordsToBeSavedAgain() {
        var title = SavedAsTyped("Trip")
        title.typed = "Trip notes"
        title.startSaving("Trip notes")
        title.finishSaving("Trip notes", succeeded: false)

        XCTAssertEqual(title.typed, "Trip notes")
        XCTAssertTrue(title.hasUnsavedTyping)
    }

    func testAnEarlierSaveFailingLeavesTheLaterOneOnItsWayOut() {
        var title = SavedAsTyped("Trip")
        title.typed = "Trip notes for May"
        title.startSaving("Trip notes")
        title.startSaving("Trip notes for May")
        title.finishSaving("Trip notes", succeeded: false)
        XCTAssertFalse(title.hasUnsavedTyping)

        title.finishSaving("Trip notes for May", succeeded: false)
        XCTAssertTrue(title.hasUnsavedTyping)
    }

    func testARenameFromElsewhereLeavesWordsOnTheirWayOutInTheField() {
        var title = SavedAsTyped("Trip")
        title.typed = "Trip notes"
        title.startSaving("Trip notes")
        title.reread("Lisbon", isEditing: true)

        XCTAssertEqual(title.typed, "Trip notes")
    }

    func testAFieldThatWasLeftTakesWhatIsStored() {
        var title = SavedAsTyped("Trip")
        title.typed = "Trip notes "
        title.reread("Trip notes", isEditing: false)

        XCTAssertEqual(title.typed, "Trip notes")
    }
}
