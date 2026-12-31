import XCTest

/// Folders, and the menu and switcher that list them.
final class FolderTests: PikosUITestCase {
    // qa: IOS-128
    func testMoveToFolderFromTheHoldMenuOffersTheOldFolderBack() {
        launch(with: ["Buy stamps"], inFolders: ["Errands": []])
        showView("Inbox")
        assertRowExists("Buy stamps")

        holdForMenu(app.collectionViews.staticTexts["Buy stamps"].firstMatch)
        XCTAssertTrue(tapInMenu(app.buttons["Move to folder"].firstMatch))
        XCTAssertTrue(tapInMenu(app.buttons["Errands"].firstMatch))
        XCTAssertTrue(app.staticTexts["Moved to Errands"].exists(within: 5))
        XCTAssertEqual(folderName(titled: "Buy stamps"), "Errands")

        app.buttons["Undo"].firstMatch.tap()
        wait(until: { self.folderName(titled: "Buy stamps") == nil })
    }

    // qa: IOS-90
    func testAFoldersColorIsSetFromItsMenu() {
        app.buttons["Switch view"].firstMatch.tap()
        let edit = app.buttons["Edit"].firstMatch
        XCTAssertTrue(edit.exists(within: Self.timeout))
        edit.tap()
        let field = app.textFields["New folder"].firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.tap()
        field.typeText("Errands\n")

        let more = app.buttons["More for Errands"].firstMatch
        XCTAssertTrue(more.exists(within: Self.timeout))
        more.tap()
        let color = app.buttons["Color"].firstMatch
        XCTAssertTrue(color.exists(within: 5), "the folder's menu holds Color")
        XCTAssertFalse(app.buttons["Rename"].firstMatch.exists, "the name beside it is typed over in place")
        color.tap()
        let red = app.buttons["Red"].firstMatch
        XCTAssertTrue(red.exists(within: 5), "Color opens the palette")
        red.tap()

        // A palette pick can leave the menu open, as the system's palettes do.
        let noColor = app.buttons["No color"].firstMatch
        if !noColor.exists(within: 2) {
            more.tap()
            color.tap()
        }
        XCTAssertTrue(noColor.exists(within: 5), "a colored folder offers No color, spelled so")
    }

    // qa: IOS-133
    func testDeletingAFolderSaysWhatWentAndUndoBringsTheFolderAndItsPagesBack() {
        launch(inFolders: ["Reading": ["Read the essay", "Return the novel"]])
        showView("Reading")
        assertRowExists("Return the novel")
        select(["Return the novel"])
        app.buttons["Complete"].firstMatch.tap()
        wait(until: { self.pageColumn("status", titled: "Return the novel") == "done" })
        let isTrashed = { (title: String) in self.pageColumn("deleted_at", titled: title) != nil }

        app.buttons["Switch view"].firstMatch.tap()
        let edit = app.buttons["Edit"].firstMatch
        XCTAssertTrue(edit.exists(within: Self.timeout))
        edit.tap()
        let more = app.buttons["More for Reading"].firstMatch
        XCTAssertTrue(more.exists(within: Self.timeout))
        more.tap()
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.exists(within: 5))
        delete.tap()

        XCTAssertTrue(
            app.staticTexts["Deleted “Reading” and its 2 pages"].exists(within: 5),
            "the finished page is counted too")
        XCTAssertTrue(more.isGone(within: Self.timeout))
        XCTAssertTrue(isTrashed("Read the essay") && isTrashed("Return the novel"))

        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.isHittable, "over the folder manager, not under it")
        undo.tap()
        XCTAssertTrue(more.exists(within: 5), "the folder is back")
        XCTAssertFalse(isTrashed("Read the essay") || isTrashed("Return the novel"), "and so are its pages")
    }

    // qa: IOS-142
    func testHoldingAFolderInTheSwitcherRenamesAndDeletesIt() {
        addFolder("Reading")
        let folder = { (name: String) in
            self.app.buttons.matching(NSPredicate(format: "label == %@", name)).firstMatch
        }

        app.buttons["Switch view"].firstMatch.tap()
        XCTAssertTrue(folder("Trash").exists(within: Self.timeout))
        holdForMenu(folder("Reading"))
        XCTAssertTrue(app.buttons["Color"].firstMatch.exists(within: 5), "the Folders sheet's menu")
        XCTAssertTrue(tapInMenu(app.buttons["Rename"].firstMatch))
        let field = app.alerts.textFields.firstMatch
        XCTAssertTrue(field.exists(within: 5))
        field.typeText(" list")
        app.alerts.buttons["Rename"].firstMatch.tap()
        XCTAssertTrue(folder("Reading list").exists(within: 5))
        XCTAssertTrue(folder("Reading list").isSelected, "the folder on screen is still the one chosen")

        holdForMenu(folder("Reading list"))
        XCTAssertTrue(tapInMenu(app.buttons["Delete"].firstMatch))
        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.exists(within: 5))
        wait(until: { undo.isHittable })
        XCTAssertFalse(folder("Reading list").exists, "the switcher has closed, so Undo isn't under it")
    }

    // qa: IOS-93
    func testAFolderNamedInThePagesFolderSearchIsMadeAndHoldsThePage() {
        launch(with: ["Return the drill"])
        showView("Inbox")
        app.collectionViews.staticTexts["Return the drill"].firstMatch.tap()
        XCTAssertTrue(textInput("Title").exists(within: Self.timeout))

        app.buttons["Folder: Inbox"].firstMatch.tap()
        let search = app.searchFields["Search or create…"].firstMatch
        XCTAssertTrue(search.exists(within: 5), "the folder chip opens a search")
        search.tap()
        search.typeText("Garage")
        app.buttons["Create “Garage”"].firstMatch.tap()

        XCTAssertTrue(
            app.buttons["Folder: Garage"].exists(within: Self.timeout),
            "the new folder holds the page")
    }

    // qa: IOS-10:3
    /// The menu is spring-loaded: a page held over the title opens it, and a folder in it takes the drop.
    func testAPageCarriedOntoAFolderInTheSwitcherMovesThere() {
        launch(with: ["Buy stamps"], inFolders: ["Errands": []], animated: true)
        showView("Inbox")
        let page = app.staticTexts["Buy stamps"].firstMatch
        XCTAssertTrue(page.exists(within: Self.timeout))

        let switcher = app.buttons["Switch view"].firstMatch
        switcher.tap()
        let folder = app.buttons.matching(NSPredicate(format: "label == 'Errands' OR label BEGINSWITH 'Errands, '")).firstMatch
        XCTAssertTrue(folder.exists(within: Self.timeout))
        let folderFrame = folder.settledFrame()
        let folderPoint = CGPoint(x: folderFrame.midX, y: folderFrame.midY)
        // On the strip of list left showing: the middle of the dimmed screen is under the menu.
        app.buttons["Close menu"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(folder.isGone(within: Self.timeout), "the menu closes before the drag")

        TouchPath(stops: [
            .init(point: CGPoint(x: page.frame.midX, y: page.frame.midY), hold: 1.2),
            .init(point: CGPoint(x: switcher.frame.midX, y: switcher.frame.midY), hold: 1.6),
            .init(point: folderPoint, hold: 0.8),
        ]).perform()

        XCTAssertTrue(
            app.staticTexts["Moved to Errands"].exists(within: 5), "the drop files the page and says where")
        XCTAssertTrue(page.isGone(within: Self.timeout), "and it leaves the Inbox")
    }

    // qa: IOS-342
    func testTheTitleOpensTheFoldersLargeAndOnceScrolledSmall() {
        launch(with: (1...30).map { "Errand \($0)" }, animated: true)
        showView("Inbox")
        assertRowExists("Errand 1")
        let trash = app.buttons["Trash"].firstMatch
        XCTAssertTrue(trash.isGone(within: Self.timeout))
        XCTAssertFalse(smallTitle.exists, "one title at a time")

        largeTitle.tap()
        XCTAssertTrue(trash.exists(within: Self.timeout), "the large title opens the folders")
        closeTheMenu()

        app.collectionViews.firstMatch.swipeUp()
        XCTAssertTrue(smallTitle.waitForHittable(), "the title is in the bar once the list has scrolled")
        XCTAssertTrue(app.buttons["Show the bar"].exists(within: 5), "and the bottom bar has shrunk with it")
        smallTitle.tap()
        XCTAssertTrue(trash.exists(within: Self.timeout), "the small title opens them too")
        closeTheMenu()

        for _ in 0..<4 where smallTitle.exists { app.collectionViews.firstMatch.swipeDown() }
        XCTAssertTrue(largeTitle.waitForHittable(), "back at the top, the title is large again")
        XCTAssertFalse(smallTitle.exists)
        XCTAssertTrue(app.buttons["List"].firstMatch.waitForHittable(), "and the bottom bar is whole")
    }

    // qa: IOS-10:3
    func testAPageCarriedThroughTheLargeTitleMovesToAFolder() {
        launch(with: ["Buy stamps"], inFolders: ["Errands": []], animated: true)
        showView("Inbox")

        carry("Buy stamps", through: largeTitle, toFolder: "Errands")
    }

    // qa: IOS-10:3
    func testAPageCarriedThroughTheSmallTitleMovesToAFolder() {
        launch(with: (1...30).map { "Errand \($0)" }, inFolders: ["Garage": []], animated: true)
        showView("Inbox")
        assertRowExists("Errand 1")
        app.collectionViews.firstMatch.swipeUp()
        XCTAssertTrue(smallTitle.waitForHittable())
        let titles = app.collectionViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Errand '"))
            .allElementsBoundByIndex
        let middle = titles.first { $0.frame.midY > app.frame.height * 0.4 }

        carry(middle?.label ?? "", through: smallTitle, toFolder: "Garage")

        for _ in 0..<4 where smallTitle.exists { app.collectionViews.firstMatch.swipeDown() }
        XCTAssertTrue(largeTitle.waitForHittable(), "and the list still scrolls")
    }

    private var largeTitle: XCUIElement { app.descendants(matching: .any)["Large title"].firstMatch }
    private var smallTitle: XCUIElement { app.descendants(matching: .any)["Small title"].firstMatch }

    /// On the strip of list left showing: the middle of the dimmed screen is under the menu.
    private func closeTheMenu() {
        app.buttons["Close menu"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["Trash"].firstMatch.isGone(within: Self.timeout), "the menu closes")
    }

    private func carry(_ title: String, through control: XCUIElement, toFolder name: String) {
        let page = app.collectionViews.staticTexts[title].firstMatch
        XCTAssertTrue(page.exists(within: Self.timeout))
        XCTAssertTrue(control.waitForHittable())
        let controlFrame = control.settledFrame()

        app.buttons["Switch view"].firstMatch.tap()
        let folder = app.buttons.matching(NSPredicate(format: "label == %@ OR label BEGINSWITH %@", name, "\(name), "))
            .firstMatch
        XCTAssertTrue(folder.exists(within: Self.timeout))
        let folderFrame = folder.settledFrame()
        closeTheMenu()

        TouchPath(stops: [
            .init(point: CGPoint(x: page.frame.midX, y: page.frame.midY), hold: 1.2),
            besideTheMenu(of: page),
            .init(point: CGPoint(x: controlFrame.minX + 30, y: controlFrame.midY), hold: 1.6),
            .init(point: CGPoint(x: folderFrame.midX, y: folderFrame.midY), hold: 0.8),
        ]).perform()

        XCTAssertTrue(app.staticTexts["Moved to \(name)"].exists(within: 5), "the drop files the page and says where")
        XCTAssertEqual(folderName(titled: title), name)
    }

    // qa: IOS-83
    func testAPageCarriedOntoTodayInTheSwitcherMovesToToday() throws {
        launch(with: ["Post the parcel"], animated: true)
        showView("Inbox")
        let page = app.staticTexts["Post the parcel"].firstMatch
        XCTAssertTrue(page.exists(within: Self.timeout))

        let switcher = app.buttons["Switch view"].firstMatch
        switcher.tap()
        let trash = app.buttons["Trash"].firstMatch
        XCTAssertTrue(trash.exists(within: Self.timeout))
        _ = trash.settledFrame()
        // The bar has a Today of its own; the menu's is the one inside the drawer.
        let today = app.buttons.matching(NSPredicate(format: "label == 'Today' OR label BEGINSWITH 'Today, '"))
            .allElementsBoundByIndex.first { $0.frame.minX < trash.frame.maxX && $0.frame.minY < trash.frame.minY }
        let todayFrame = try XCTUnwrap(today?.frame, "the menu lists Today")
        let todayPoint = CGPoint(x: todayFrame.midX, y: todayFrame.midY)
        app.buttons["Close menu"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(trash.isGone(within: Self.timeout), "the menu closes before the drag")

        TouchPath(stops: [
            .init(point: CGPoint(x: page.frame.midX, y: page.frame.midY), hold: 1.2),
            .init(point: CGPoint(x: switcher.frame.midX, y: switcher.frame.midY), hold: 1.6),
            .init(point: todayPoint, hold: 0.8),
        ]).perform()

        XCTAssertTrue(
            app.staticTexts["“Post the parcel” moved to today"].exists(within: 5),
            "the drop sends the page to today and says so")
        showView("Today")
        XCTAssertTrue(page.exists(within: Self.timeout), "and it shows on Today")
    }

    // qa: IOS-70
    func testTheMenuButtonOpensADrawerThatHoldsSettingsAndClosesFromTheStrip() {
        let menu = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(menu.exists(within: Self.timeout))
        XCTAssertFalse(app.buttons["Settings"].exists, "Settings has left the header")

        menu.tap()
        let trash = app.buttons["Trash"].firstMatch
        XCTAssertTrue(trash.exists(within: Self.timeout), "the menu holds the trash")
        XCTAssertLessThan(trash.frame.maxX, app.frame.maxX - 40, "and leaves a strip of the list beside it")
        app.buttons["Close menu"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(trash.isGone(within: Self.timeout), "a tap on the strip closes it")

        menu.tap()
        app.buttons["Settings"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Settings"].exists(within: Self.timeout), "and Settings opens from it")
    }

    // qa: IOS-71
    func testASwipeInFromTheLeftEdgeOpensTheMenuAndASwipeBackClosesIt() {
        launch(animated: true)
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.exists(within: Self.timeout))

        app.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.5))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.5)))
        let trash = app.buttons["Trash"].firstMatch
        XCTAssertTrue(trash.exists(within: Self.timeout), "the swipe opens the menu")

        app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.6))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.05, dy: 0.6)))
        XCTAssertTrue(trash.isGone(within: Self.timeout), "and a swipe back closes it")
    }

    func testAFolderThatCannotBeMadeKeepsTheFolderManagerOpenWithItsName() {
        app.buttons["Switch view"].firstMatch.tap()
        let edit = app.buttons["Edit"].firstMatch
        XCTAssertTrue(edit.exists(within: Self.timeout))
        edit.tap()
        let field = app.textFields["New folder"].firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        alterWorkspace("CREATE TRIGGER refuse BEFORE INSERT ON folders BEGIN SELECT RAISE(ABORT, 'refused'); END")
        field.tap()
        field.typeText("Errands\n")
        dismissTheFailure()

        XCTAssertTrue(app.navigationBars["Folders"].isHittable, "the folder manager is still open")
        XCTAssertEqual(field.value as? String, "Errands", "with the name to try again")
        alterWorkspace("DROP TRIGGER refuse")
        app.buttons["Add"].firstMatch.tap()
        XCTAssertTrue(app.buttons["More for Errands"].firstMatch.exists(within: Self.timeout))
    }

    func testAPageThatCannotBeRestoredKeepsTheTrashOpen() {
        launch(with: ["Old receipt"])
        deleteFromTheInbox("Old receipt")
        app.buttons["Switch view"].firstMatch.tap()
        app.buttons["Trash"].firstMatch.tap()
        let restore = app.buttons["Restore"].firstMatch
        XCTAssertTrue(app.navigationBars["Trash"].exists(within: Self.timeout))
        XCTAssertTrue(row(titled: "Old receipt").exists(within: Self.timeout))
        alterWorkspace("CREATE TRIGGER refuse BEFORE UPDATE ON pages BEGIN SELECT RAISE(ABORT, 'refused'); END")

        row(titled: "Old receipt").swipeLeft()
        XCTAssertTrue(restore.exists(within: 5))
        restore.tap()
        dismissTheFailure()

        XCTAssertTrue(app.navigationBars["Trash"].isHittable, "the trash is still open")
    }

    // qa: IOS-09:2
    func testFoldersRearrangedOnThePhoneKeepTheirOrderAfterARelaunch() {
        launch(animated: true)
        app.buttons["Switch view"].firstMatch.tap()
        let edit = app.buttons["Edit"].firstMatch
        XCTAssertTrue(edit.exists(within: Self.timeout))
        edit.tap()
        let field = app.textFields["New folder"].firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.tap()
        field.typeText("Alpha\n")
        field.typeText("Beta\n")

        let handle = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder' AND label CONTAINS 'Beta'")).firstMatch
        XCTAssertTrue(handle.exists(within: Self.timeout), "the folder manager shows reorder handles")
        handle.press(forDuration: 0.6, thenDragTo: app.textFields["Alpha"].firstMatch, withVelocity: .slow, thenHoldForDuration: 0.5)
        app.navigationBars["Folders"].buttons["Done"].tap()

        app.terminate()
        app.launch()
        app.buttons["Switch view"].firstMatch.tap()
        let folder = { (name: String) in
            self.app.buttons.matching(NSPredicate(format: "label == %@ OR label BEGINSWITH %@", name, "\(name), ")).firstMatch
        }
        XCTAssertTrue(folder("Beta").exists(within: Self.timeout))
        XCTAssertLessThan(folder("Beta").frame.minY, folder("Alpha").frame.minY, "the order was saved, not just drawn")
    }
}
