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
        title.saved("Trip notes")
        title.reread("Trip notes", isEditing: true)

        XCTAssertEqual(title.typed, "Trip notes ")
        XCTAssertFalse(title.hasUnsavedTyping)
    }

    func testAFieldThatWasLeftTakesWhatIsStored() {
        var title = SavedAsTyped("Trip")
        title.typed = "Trip notes "
        title.reread("Trip notes", isEditing: false)

        XCTAssertEqual(title.typed, "Trip notes")
    }
}
