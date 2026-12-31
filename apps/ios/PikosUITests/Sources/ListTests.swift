import XCTest

/// The page list: what it opens on, its rows, their swipes and the order they keep.
final class ListTests: PikosUITestCase {
    // qa: IOS-72:2
    func testARowsRepeatMarkDateAndFolderDotShareItsTitlesLine() {
        launch(with: ["Buy stamps today"], inFolders: ["Errands": ["Water the plants today every day"]])
        assertRowExists("Water the plants")
        let row = row(titled: "Water the plants")
        let title = row.staticTexts["Water the plants"].firstMatch.frame
        let date = row.buttons["When: Today"].firstMatch
        let repeats = row.descendants(matching: .any).matching(identifier: "Repeats").firstMatch.frame
        let dot = row.descendants(matching: .any).matching(identifier: "In Errands").firstMatch.frame

        XCTAssertEqual(repeats.midY, title.midY, accuracy: 3, "the repeat mark is on the title's line")
        XCTAssertEqual(dot.midY, title.midY, accuracy: 3, "and so is the folder's dot")
        XCTAssertLessThan(repeats.midX, date.frame.midX, "the mark comes before the date")
        XCTAssertGreaterThan(dot.midX, date.frame.midX, "and the dot after it")
        XCTAssertEqual(
            row.frame.height, self.row(titled: "Buy stamps").frame.height, accuracy: 1, "so the row takes one line")

        date.tap()
        XCTAssertTrue(app.buttons["Next week"].exists(within: 5), "a tap on Today opens the menu of days")
    }

    // qa: IOS-72:2
    func testALongTitleGivesWayToItsRowsDateAndFolderDot() {
        let title = "Ask the landlord about the parking permit and the broken gate at the back of the building"
        launch(inFolders: ["Errands": ["\(title) today every day"]])
        assertRowExists(title)
        let row = row(titled: title)
        let date = row.buttons["When: Today"].firstMatch.frame
        let dot = row.descendants(matching: .any).matching(identifier: "In Errands").firstMatch.frame

        XCTAssertLessThan(row.staticTexts[title].firstMatch.frame.maxX, date.minX, "the title stops before the date")
        XCTAssertGreaterThan(dot.midX, date.midX)
        XCTAssertLessThan(dot.maxX, row.frame.maxX, "and the dot is whole")
        XCTAssertLessThan(date.height, 50, "with the date on one line")
    }

    // qa: IOS-01
    func testTheAppLaunchesOnTodayWithTheBar() {
        let switcher = app.buttons["Switch view"].firstMatch
        XCTAssertTrue(switcher.exists(within: Self.timeout), "the app should open on the list")
        XCTAssertEqual(switcher.value as? String, "Today", "and on Today")
        XCTAssertTrue(app.buttons["New page"].firstMatch.exists, "with a way to add a page")
        XCTAssertTrue(app.buttons["Calendar"].firstMatch.exists, "and the way to the calendar")
    }

    // qa: IOS-170
    func testListAndCalendarAreOneGroupWithSearchAndCaptureOutsideIt() {
        let tabs = app.otherElements["Pane tabs"].firstMatch
        XCTAssertTrue(tabs.exists(within: Self.timeout), "the pair is a group of its own")
        XCTAssertEqual(Set(tabs.buttons.allElementsBoundByIndex.map(\.label)), ["List", "Calendar"])
        let list = tabs.buttons["List"].firstMatch
        let calendar = tabs.buttons["Calendar"].firstMatch
        XCTAssertTrue(list.isSelected)

        calendar.tap()
        wait(until: { calendar.isSelected && !list.isSelected })
    }

    // qa: IOS-100:2
    func testANewWorkspacesLessonsWaitForTomorrowMorningAndNeverRemind() {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        let tomorrow = formatter.string(from: Calendar.current.date(byAdding: .day, value: 1, to: Date())!)

        XCTAssertTrue(app.staticTexts["What’s coming up this week?"].exists(within: Self.timeout), "Today is left for your own first page")
        XCTAssertEqual(scheduledStart(titled: "Welcome to Pikos"), "\(tomorrow)T09:00:00")
        XCTAssertEqual(scheduledStart(titled: "Link this page to another"), "\(tomorrow)T09:30:00")
        XCTAssertNil(scheduledStart(titled: "Shortcuts and tips"), "and the tips stay undated")

        let neverReminds = "(SELECT group_concat(minutes_before) FROM page_reminders r WHERE r.page_id = pages.id)"
        XCTAssertEqual(pageColumn(neverReminds, titled: "Welcome to Pikos"), "-1", "the dated pages never remind")
        XCTAssertEqual(pageColumn(neverReminds, titled: "Link this page to another"), "-1")
    }

    // qa: IOS-100:2
    func testLessonsLeftAloneLoseTheirDateOnceTheirDayHasPassed() {
        launch(plantedDaysAgo: 2)
        XCTAssertTrue(app.buttons["Switch view"].firstMatch.exists(within: Self.timeout))
        wait(until: { self.pageId(titled: "Shortcuts and tips") != nil })

        wait(until: { self.scheduledStart(titled: "Welcome to Pikos") == nil })
        wait(until: { self.scheduledStart(titled: "Link this page to another") == nil })
        XCTAssertFalse(app.staticTexts["Overdue"].exists)

        showView("Start here")
        assertRowExists("Welcome to Pikos", "and stay in their folder")
    }

    // qa: IOS-244:2
    func testAFirstLaunchAsksForOnePageAndStopsOnceOneIsAdded() {
        let question = app.staticTexts["What’s coming up this week?"].firstMatch
        XCTAssertTrue(question.exists(within: Self.timeout))
        XCTAssertTrue(app.staticTexts["Try “Call the dentist today 3pm”"].exists, "the Mac's example, in its words")
        XCTAssertTrue(app.buttons["Connect a calendar"].exists)

        app.buttons["Add a page"].firstMatch.tap()
        let input = textInput("What needs doing?")
        XCTAssertTrue(input.exists(within: Self.timeout))
        XCTAssertTrue(app.keyboards.firstMatch.exists(within: Self.timeout), "one tap and you can type")
        app.typeText("Buy stamps tomorrow")
        app.buttons["Add"].firstMatch.tap()

        XCTAssertTrue(
            app.staticTexts["Nothing scheduled for today"].exists(within: Self.timeout),
            "a page for tomorrow leaves Today empty, and nothing is asked again")
        XCTAssertFalse(question.exists)
        XCTAssertFalse(app.buttons["Connect a calendar"].exists)
    }

    // qa: IOS-158
    func testPullingAnEmptyListDownShowsWhatArrivedFromElsewhere() {
        launch(with: ["Trip notes"], animated: true)
        showView("Inbox")
        assertRowExists("Trip notes")
        alterWorkspace(
            "UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Trip notes'")
        pullDown(on: row(titled: "Trip notes"))
        let empty = app.staticTexts["Inbox clear"].firstMatch
        XCTAssertTrue(empty.exists(within: Self.timeout))

        alterWorkspace("UPDATE pages SET deleted_at = NULL WHERE title = 'Trip notes'")
        pullDown(on: empty)
        assertRowExists("Trip notes", "the pull reads the list again")
    }

    // qa: IOS-89
    func testATrashedPageIsDeletedForeverAndTheTrashEmpties() {
        let titles = ["Old receipt", "Old flyer"]
        launch(with: titles)
        showView("Inbox")
        for title in titles {
            assertRowExists(title)
            row(titled: title).swipeLeft()
            app.buttons["Delete"].firstMatch.tap()
            XCTAssertTrue(row(titled: title).isGone(within: Self.timeout))
        }
        app.buttons["Switch view"].firstMatch.tap()
        app.buttons["Trash"].firstMatch.tap()

        let receipt = app.cells.containing(.staticText, identifier: "Old receipt").firstMatch
        XCTAssertTrue(receipt.exists(within: Self.timeout))
        XCTAssertTrue(
            app.staticTexts["Deleted today"].firstMatch.exists, "a row dates its delete by the day, as the Mac does")

        receipt.swipeLeft()
        app.buttons["Delete forever"].firstMatch.tap()
        let confirm = app.sheets.buttons["Delete forever"].firstMatch
        XCTAssertTrue(confirm.exists(within: 5), "a permanent delete asks first")
        XCTAssertTrue(app.staticTexts["“Old receipt” will be gone for good. You can’t undo this."].exists)
        confirm.tap()
        XCTAssertTrue(receipt.isGone(within: Self.timeout), "and the page leaves the trash")
        XCTAssertNil(pageId(titled: "Old receipt"), "gone from the workspace, not only the list")

        let trashBar = app.navigationBars["Trash"]
        XCTAssertTrue(trashBar.buttons["Done"].exists)
        XCTAssertFalse(trashBar.buttons["Empty trash…"].exists, "the top corners only leave")
        app.buttons["Empty trash…"].firstMatch.tap()
        let empty = app.sheets.buttons["Empty trash"].firstMatch
        XCTAssertTrue(empty.exists(within: 5), "emptying asks first")
        XCTAssertTrue(app.staticTexts["Every page in the trash will be gone for good. You can’t undo this."].exists)
        empty.tap()
        XCTAssertTrue(app.staticTexts["Nothing deleted"].exists(within: 5), "and the trash is empty")
        XCTAssertNil(pageId(titled: "Old flyer"))
    }

    // qa: IOS-315
    func testATrashThatCantBeReadSaysSoAndTriesAgain() {
        launch(with: ["Old receipt"])
        showView("Inbox")
        assertRowExists("Old receipt")
        alterWorkspace("UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Old receipt'")
        app.buttons["Switch view"].firstMatch.tap()
        let trash = app.buttons["Trash"].firstMatch
        XCTAssertTrue(trash.exists(within: 5))
        alterWorkspace("ALTER TABLE pages RENAME TO pages_away")

        trash.tap()
        dismissTheFailure()
        XCTAssertTrue(app.staticTexts["Couldn’t load the trash"].exists(within: 5))
        XCTAssertFalse(app.staticTexts["Nothing deleted"].exists, "nobody is told a page they want back is gone")

        alterWorkspace("ALTER TABLE pages_away RENAME TO pages")
        app.buttons["Try again"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Trash"].exists)
        XCTAssertTrue(app.buttons["Empty trash…"].exists(within: 5), "the page is there once it can be read")
    }

    // qa: IOS-203
    func testRestoringACalendarsPageFromTheTrashAsksFirst() {
        launch(with: ["Standup today"])
        assertRowExists("Standup")
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: Self.timeout))
        alterWorkspace(
            """
            INSERT INTO sync_account (id, provider, display_name, auth_kind, created_at, updated_at)
            VALUES ('account', 'caldav', 'Work', 'basic', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
            INSERT INTO page_sync (id, page_id, account_id, provider, calendar_id, external_id, ical_uid, created_at)
            SELECT 'link', id, 'account', 'caldav', 'work', 'standup', 'standup', created_at
            FROM pages WHERE title = 'Standup';
            UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Standup'
            """)
        app.terminate()
        app.launch()
        app.buttons["Switch view"].firstMatch.tap()
        let trash = app.buttons["Trash"].firstMatch
        XCTAssertTrue(trash.exists(within: Self.timeout))
        trash.tap()
        let standup = app.cells.containing(.staticText, identifier: "Standup").firstMatch
        XCTAssertTrue(standup.exists(within: Self.timeout))

        holdForMenu(standup)
        let deleteForever = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Delete forever…'")).firstMatch
        XCTAssertTrue(deleteForever.exists(within: 5), "the menu still names it")
        XCTAssertFalse(deleteForever.isEnabled, "but only the calendar can delete its page for good")
        tapInMenu(app.buttons["Restore"].firstMatch)
        XCTAssertTrue(app.staticTexts["Restore “Standup”?"].exists(within: 5), "a calendar's page asks first")
        XCTAssertNotNil(pageColumn("deleted_at", titled: "Standup"), "and stays in the trash meanwhile")
        app.sheets.buttons["Restore"].firstMatch.tap()

        XCTAssertTrue(app.staticTexts["Nothing deleted"].exists(within: Self.timeout))
        XCTAssertTrue(app.staticTexts["Restored “Standup” to Inbox"].exists(within: 5), "the notice says where it went")
        XCTAssertNil(pageColumn("deleted_at", titled: "Standup"), "the page is out of the trash")
    }

    // qa: IOS-04:2
    /// The checkbox sits beside the link rather than inside it, so it has to be proven to land.
    func testTickingAPageMovesItOutOfTheOpenList() {
        launch(with: ["Buy milk today"])
        assertRowExists("Buy milk")

        row(titled: "Buy milk").buttons["Mark as done"].firstMatch.tap()

        XCTAssertTrue(
            row(titled: "Buy milk").isGone(within: Self.timeout),
            "a ticked page leaves the open list")
        XCTAssertTrue(
            app.buttons["Completed (1)"].exists(within: Self.timeout),
            "and is counted as finished")
        XCTAssertTrue(
            app.staticTexts["All done for today"].exists, "the last of today's pages ends the day")
        XCTAssertTrue(app.staticTexts["You finished 1 page."].exists, "and says what it added up to")
    }

    // qa: IOS-234:2
    func testASkippedPageIsUnderCompletedUncountedAndComesBackByUndoOrItsBox() {
        launch(with: ["Write proposal today"])
        assertRowExists("Write proposal")

        holdForMenu(app.collectionViews.staticTexts["Write proposal"].firstMatch)
        tapInMenu(app.buttons["Skip"].firstMatch)
        XCTAssertTrue(app.staticTexts["Skipped “Write proposal”"].exists(within: Self.timeout))
        XCTAssertEqual(pageColumn("status", titled: "Write proposal"), "skipped")
        app.buttons["Undo"].firstMatch.tap()
        wait(until: { self.pageColumn("status", titled: "Write proposal") == "not_started" })

        assertRowExists("Write proposal")
        holdForMenu(app.collectionViews.staticTexts["Write proposal"].firstMatch)
        tapInMenu(app.buttons["Skip"].firstMatch)
        let completed = app.buttons["Completed"].firstMatch
        XCTAssertTrue(completed.exists(within: Self.timeout), "a skipped page isn't in the count")
        XCTAssertFalse(app.staticTexts["All done for today"].exists, "and skipping isn't finishing the day")
        completed.tap()
        assertRowExists("Write proposal")

        row(titled: "Write proposal").buttons["Reopen"].firstMatch.tap()
        wait(until: { self.pageColumn("status", titled: "Write proposal") == "not_started" })
    }

    // qa: IOS-04:2
    func testTheCompletedSectionLoadsAgainAfterSwitchingViews() {
        launch(with: ["Buy milk"])
        showView("Inbox")
        assertRowExists("Buy milk")
        app.buttons["Mark as done"].firstMatch.tap()
        let completed = app.buttons["Completed (1)"]
        XCTAssertTrue(completed.exists(within: Self.timeout))
        completed.tap()
        assertRowExists("Buy milk", "opening the section shows what was finished")

        showView("Start here")
        showView("Inbox")

        XCTAssertTrue(completed.exists(within: Self.timeout))
        XCTAssertEqual(completed.value as? String, "Collapsed", "a view switched to starts with the section closed")
        completed.tap()
        assertRowExists("Buy milk", "and opening it loads that view's finished pages")
        XCTAssertFalse(app.staticTexts["Loading…"].exists)
    }

    // qa: IOS-291
    func testAListThatCannotBeReadSaysSoAndTriesAgain() {
        launch(with: ["Call the plumber today", "Order the paint"])
        assertRowExists("Call the plumber")
        alterWorkspace("ALTER TABLE pages RENAME TO pages_away")

        showView("Inbox")
        dismissTheFailure()

        XCTAssertTrue(app.staticTexts["Couldn’t load this list"].exists(within: Self.timeout))
        XCTAssertFalse(row(titled: "Call the plumber").exists, "Today's pages aren't shown as the Inbox's")
        alterWorkspace("ALTER TABLE pages_away RENAME TO pages")
        app.buttons["Try again"].firstMatch.tap()
        assertRowExists("Order the paint")
    }

    // qa: IOS-292
    func testFinishedPagesThatCannotBeReadAreNotSaidToBeNone() {
        launch(with: ["Order the paint"])
        showView("Inbox")
        assertRowExists("Order the paint")
        app.buttons["Mark as done"].firstMatch.tap()
        let completed = app.buttons["Completed (1)"]
        XCTAssertTrue(completed.exists(within: Self.timeout))
        alterWorkspace("ALTER TABLE pages RENAME TO pages_away")

        completed.tap()
        dismissTheFailure()

        XCTAssertFalse(app.staticTexts["No completed pages"].exists)
        XCTAssertEqual(completed.value as? String, "Collapsed", "closed, so a tap tries again")
        alterWorkspace("ALTER TABLE pages_away RENAME TO pages")
        completed.tap()
        assertRowExists("Order the paint")
    }

    func testStartHereOffersToConnectACalendarAndOpensCalendarAccounts() {
        launch(with: ["Buy milk"])
        showView("Inbox")
        assertRowExists("Buy milk")
        let connect = app.buttons["Connect your calendar"]
        XCTAssertFalse(connect.exists, "only the Start here list offers it")

        showView("Start here")
        XCTAssertTrue(connect.exists(within: Self.timeout), "Start here offers to connect a calendar")
        XCTAssertGreaterThanOrEqual(connect.frame.height, 44, "a finger's height")
        connect.tap()

        XCTAssertTrue(
            app.navigationBars["Calendar accounts"].exists(within: Self.timeout),
            "the offer opens Settings on Calendar accounts")
    }

    // qa: IOS-121
    func testPullingTheListDownShowsWhatChangedElsewhere() {
        launch(with: ["Trip notes today"], animated: true)
        assertRowExists("Trip notes")
        alterWorkspace(
            "UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Trip notes'")
        let trashed = row(titled: "Trip notes")
        XCTAssertTrue(trashed.exists, "the list shows it until it's read again")

        pullDown(on: trashed)

        XCTAssertTrue(trashed.isGone(within: Self.timeout), "the pull reads the list again")
        let spinner = app.collectionViews.activityIndicators.firstMatch
        XCTAssertTrue(spinner.isGone(within: Self.timeout), "and the pull ends")
    }

    // qa: IOS-246
    func testRowsAndBlocksFadeWhenTheyChangeAndNotWhenTheViewDoes() {
        let hour = min(max(Calendar.current.component(.hour, from: Date()), 7), 21)
        let clock = "\(hour % 12 == 0 ? 12 : hour % 12)\(hour < 12 ? "am" : "pm")"
        launch(with: ["Trip notes today", "Dentist today at \(clock) for 1h"], animated: true)
        assertRowExists("Trip notes")
        let atLaunch = times("rows")
        alterWorkspace(
            "UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Trip notes'")
        pullDown(on: row(titled: "Trip notes"))
        XCTAssertTrue(row(titled: "Trip notes").isGone(within: Self.timeout))
        XCTAssertEqual(times("rows"), atLaunch + 1, "a row a sync takes out fades")

        showView("Start here")
        XCTAssertTrue(app.buttons["Connect your calendar"].exists(within: Self.timeout))
        showView("Inbox")
        assertRowExists("Dentist")
        XCTAssertEqual(times("rows"), atLaunch + 1, "another view's rows are just there")

        app.buttons["Calendar"].firstMatch.tap()
        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        XCTAssertTrue(block.exists(within: Self.timeout), "the page is on the calendar")
        let before = times("blocks")
        app.buttons["Next"].firstMatch.tap()
        app.buttons["Previous"].firstMatch.tap()
        XCTAssertTrue(block.exists(within: Self.timeout))
        XCTAssertEqual(times("blocks"), before, "another week's blocks are just there")

        holdForMenu(block)
        tapInMenu(app.buttons["Complete"].firstMatch)
        wait(until: { self.times("blocks") == before + 1 })
    }

    // qa: IOS-247
    func testTenQuickTicksEachLeaveAloneAndTheLastTurnsTheSunInOnce() {
        let titles = [
            "Apples", "Bread", "Cheese", "Dates", "Eggs", "Flour", "Grapes", "Honey", "Icing", "Jam",
        ]
        launch(with: titles.map { "\($0) today" }, animated: true)
        assertRowExists("Apples")
        wait(until: { self.pageColumn("title", titled: "Jam") != nil })

        // From the last, since a row above one that leaves doesn't move as it's tapped.
        for title in titles.reversed() { row(titled: title).buttons["Mark as done"].firstMatch.tap() }

        XCTAssertTrue(app.staticTexts["All done for today"].exists(within: Self.timeout))
        XCTAssertTrue(app.staticTexts["You finished 10 pages."].exists(within: Self.timeout))
        XCTAssertEqual(times("tick"), 10, "each row leaves by itself")
        wait(until: { self.times("sun") == 1 })
        XCTAssertEqual(times("no tomorrow"), 0, "the day's end arrives whole, with what tomorrow starts with")

        showView("Start here")
        XCTAssertTrue(app.buttons["Connect your calendar"].exists(within: Self.timeout))
        endInBackgroundAndRelaunch()
        XCTAssertEqual(times("sun"), 1, "an empty view that is only opened is still")
    }

    // qa: IOS-289
    func testARepeatingPageThatEndsTheDayShowsWhatTomorrowStartsWithAtOnce() {
        launch(with: ["Stretch every day"], animated: true)
        assertRowExists("Stretch")

        row(titled: "Stretch").buttons["Mark as done"].firstMatch.tap()

        wait(until: { self.times("sun") == 1 })
        XCTAssertEqual(times("no tomorrow"), 0, "the day's end arrives whole")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Tomorrow starts with'")).firstMatch.exists)
    }

    // qa: IOS-248
    func testTodayPingsTheNowDotAndAPageAddedOnTheCalendarIsRinged() {
        launch(with: ["Buy milk today"], animated: true)
        assertRowExists("Buy milk")
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Next"].firstMatch.exists(within: Self.timeout))
        XCTAssertEqual(times("now"), 0, "opening the calendar is still")

        app.buttons["Next"].firstMatch.tap()
        app.buttons["Today"].firstMatch.tap()
        wait(until: { self.times("now") == 1 })

        quickAdd("Dentist today")
        wait(until: { self.times("ring") == 1 })
    }

    // qa: IOS-290
    func testAPageAddedOutOfSightRingsTheCountThatHoldsIt() {
        launch(with: ["Buy milk today", "Water the fern today"], animated: true)
        assertRowExists("Buy milk")
        app.buttons["Calendar"].firstMatch.tap()

        quickAdd("Late call today at 10pm for 1h")
        wait(until: { self.times("ring") == 1 })

        quickAdd("Post the parcel today")
        wait(until: { self.times("ring") == 2 })
    }

    private func times(_ moment: String) -> Int { movedFeedback().filter { $0 == moment }.count }

    // qa: IOS-09:2
    func testAnInboxRearrangedByHandKeepsItsOrderAfterARelaunch() {
        launch(with: ["Alpha errand", "Beta errand", "Gamma errand"], animated: true)
        showView("Inbox")
        assertRowExists("Gamma errand")
        app.buttons["Select"].firstMatch.tap()

        let handle = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder' AND label CONTAINS 'Gamma'")).firstMatch
        XCTAssertTrue(handle.exists(within: Self.timeout), "select mode shows reorder handles")
        let alpha = app.staticTexts["Alpha errand"].firstMatch
        handle.press(forDuration: 0.6, thenDragTo: alpha, withVelocity: .slow, thenHoldForDuration: 0.5)

        app.buttons["Done"].firstMatch.tap()
        let gamma = app.staticTexts["Gamma errand"].firstMatch
        XCTAssertTrue(gamma.exists(within: Self.timeout))
        XCTAssertLessThan(gamma.frame.minY, alpha.frame.minY, "the dragged row stays above the one it was dropped on")

        app.terminate()
        app.launch()
        showView("Inbox")
        XCTAssertTrue(gamma.exists(within: Self.timeout))
        XCTAssertLessThan(gamma.frame.minY, alpha.frame.minY, "the order was saved, not just drawn")
    }

    // qa: IOS-12:2
    /// The desktop's signature move on a phone: lift a page, drop it on an hour of today.
    /// One press, two outcomes: still opens the menu, moving carries the page (the drag tests below).
    func testHoldingARowStillOpensItsMenu() {
        launch(with: ["Plan the offsite today"])
        let title = app.collectionViews.staticTexts["Plan the offsite"].firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))

        holdForMenu(title, duration: 1.2)

        XCTAssertTrue(app.buttons["Tomorrow"].exists(within: 5), "the page menu is open")
        XCTAssertFalse(app.buttons["Undo"].exists, "and nothing was moved")
    }

    // qa: IOS-16
    func testEveryListSwipesLeftToTheSameOptionsInTheSameOrder() {
        launch(with: ["Book the car in", "Renew the passport", "Water the plants today", "Pay the rent tomorrow"])
        let options = ["Tomorrow", "When", "Folder", "Delete"]

        assertRowExists("Water the plants")
        XCTAssertEqual(swipeOptions(on: row(titled: "Water the plants")), options, "Today")

        showView("Upcoming")
        assertRowExists("Pay the rent")
        XCTAssertEqual(swipeOptions(on: row(titled: "Pay the rent")), options, "Upcoming")

        showView("Inbox")
        assertRowExists("Renew the passport")
        row(titled: "Renew the passport").buttons["Mark as done"].firstMatch.tap()
        let completed = app.buttons["Completed (1)"]
        XCTAssertTrue(completed.exists(within: Self.timeout))
        completed.tap()
        assertRowExists("Renew the passport")
        XCTAssertEqual(swipeOptions(on: row(titled: "Renew the passport")), options, "Completed")
        XCTAssertEqual(swipeOptions(on: row(titled: "Book the car in")), options, "Inbox")

        app.buttons["Delete"].firstMatch.tap()
        XCTAssertTrue(row(titled: "Book the car in").isGone(within: Self.timeout))
        app.buttons["Search"].firstMatch.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.exists(within: Self.timeout))
        field.typeText("rent")
        let result = app.buttons["Pay the rent"]
        XCTAssertTrue(result.exists(within: Self.timeout))
        XCTAssertEqual(swipeOptions(on: result), options, "Search")

        app.navigationBars.buttons["Back"].firstMatch.tap()
        app.buttons["Switch view"].firstMatch.tap()
        app.buttons["Trash"].firstMatch.tap()
        let trashed = row(titled: "Book the car in")
        XCTAssertTrue(trashed.exists(within: Self.timeout))
        XCTAssertEqual(swipeOptions(on: trashed), ["Restore", "Delete forever"], "Trash")
    }

    /// What a left swipe shows, from the screen's edge inwards.
    private func swipeOptions(on element: XCUIElement) -> [String] {
        element.swipeLeft()
        let names = ["Today", "Tomorrow", "When", "Folder", "Delete", "Restore", "Delete forever"]
        let shown = app.collectionViews.buttons.matching(NSPredicate(format: "label IN %@", names))
        _ = shown.matching(NSPredicate(format: "label BEGINSWITH 'Delete'")).firstMatch.exists(within: 5)

        // A trashed row also has a Restore button of its own, further in than the swipe's.
        var seen = Set<String>()
        return shown.allElementsBoundByIndex
            .sorted { $0.frame.minX > $1.frame.minX }
            .map(\.label)
            .filter { seen.insert($0).inserted }
    }

    // qa: IOS-127
    func testTheNoticeLeavesByItselfUnlessAScreenReaderOrSwitchNeedsItToWait() {
        let pastTheCountdown: TimeInterval = 12
        launch(with: ["Alpha errand", "Beta errand"], animated: true)
        let undo = app.buttons["Undo"].firstMatch

        deleteFromTheInbox("Alpha errand")
        XCTAssertTrue(undo.exists(within: 5))
        XCTAssertFalse(app.buttons["Close"].exists, "a notice that leaves needs no way to close it")
        Thread.sleep(forTimeInterval: pastTheCountdown)
        XCTAssertFalse(undo.exists, "the notice leaves by itself")

        app.terminate()
        app.launchEnvironment["PIKOS_NOTICE_WAITS"] = "1"
        app.launch()
        deleteFromTheInbox("Beta errand")
        XCTAssertTrue(undo.exists(within: 5))
        Thread.sleep(forTimeInterval: pastTheCountdown)
        XCTAssertTrue(undo.exists, "the notice waits to be used")

        app.buttons["Close"].firstMatch.tap()
        XCTAssertTrue(undo.isGone(within: Self.timeout), "or closed")
    }

    // qa: IOS-67
    /// Delete ends the left swipe and goes to the trash with Undo.
    func testARowSwipesLeftToDeleteWithUndo() {
        launch(with: ["Return the library book"], animated: true)
        showView("Inbox")
        assertRowExists("Return the library book")
        row(titled: "Return the library book").swipeLeft()
        let delete = app.buttons["Delete"].firstMatch
        XCTAssertTrue(delete.exists(within: 5))
        delete.tap()

        XCTAssertTrue(app.buttons["Undo"].exists(within: 5), "the delete offers itself back")
        XCTAssertTrue(row(titled: "Return the library book").isGone(within: Self.timeout), "and it leaves the Inbox")
    }

    func testTheNotSyncingBannersButtonsAreLargeEnoughToTap() {
        app.terminate()
        app.launchEnvironment["PIKOS_SYNC_STOPPED"] = "account"
        app.launch()
        let join = app.buttons["Sync with this account"].firstMatch
        XCTAssertTrue(join.exists(within: Self.timeout), "the banner is up")
        let hide = app.buttons["Hide until Pikos opens again"].firstMatch

        for button in [join, hide] {
            XCTAssertGreaterThanOrEqual(button.frame.height, 44, button.label)
            XCTAssertGreaterThanOrEqual(button.frame.width, 44, button.label)
        }
        above(hide, by: 18).tap()
        XCTAssertTrue(join.isGone(within: Self.timeout), "a tap near the cross's edge hides the banner")
    }

    func testARowsDateAndUndoAnswerAFingerJustOutsideTheirWords() {
        launch(with: ["Water the plants today", "Return the library book"])
        showView("Inbox")
        assertRowExists("Water the plants")

        let date = app.buttons["When: Today"].firstMatch
        XCTAssertTrue(date.exists(within: Self.timeout))
        above(date, by: 12).tap()
        XCTAssertTrue(app.buttons["Next week"].exists(within: 5), "a tap above the date's words opens its menu")
        app.buttons["Tomorrow"].firstMatch.tap()
        XCTAssertTrue(app.buttons["When: Tomorrow"].exists(within: 5))

        openPage("Water the plants")
        app.navigationBars.buttons.firstMatch.tap()

        deleteFromTheInbox("Return the library book")
        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.exists(within: 5))
        above(undo, by: 16).tap()
        assertRowExists("Return the library book", "a tap above Undo's word takes the delete back")
    }

    /// A point straight above the middle of an element: its words are centred, so `points` past half
    /// their height lands outside them.
    private func above(_ element: XCUIElement, by points: CGFloat) -> XCUICoordinate {
        element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).withOffset(CGVector(dx: 0, dy: -points))
    }

    private func pullDown(on element: XCUIElement) {
        let from = element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 400)))
    }
}
