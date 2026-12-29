import XCTest

/// Every screen, sheet, dialog, menu and popover, screenshotted for design review.
///
/// Not part of the tier-1 gate: run it on its own with `-only-testing:PikosUITests/ScreenTour`
/// and export the attachments. Each screenshot is named `section|order|title`, which is what the
/// PDF script sorts and captions by. A surface the tour cannot reach is recorded in a `missed`
/// attachment and fails the run at the end, so one moved label does not cost the other sixty shots
/// but does not pass either. Each surface also gets the system accessibility audit, its findings in an
/// `accessibility` attachment, and one `KnownAuditIssue` doesn't list fails the run the same way.
final class ScreenTour: PikosUITestCase {
    override class var launchEnvironment: [String: String] {
        var environment = ["PIKOS_DEMO": "1"]
        if let region { environment["TZ"] = region.zone }
        return environment
    }

    /// Set with `TEST_RUNNER_PIKOS_TOUR_REGION=hebrew`; the simulator's own region otherwise.
    private static let region = ProcessInfo.processInfo.environment["PIKOS_TOUR_REGION"].map { name in
        guard let region = Region(rawValue: name) else { fatalError("no tour region named \(name)") }
        return region
    }

    /// A phone set up far from the en_US Gregorian one the tour usually sees.
    private enum Region: String {
        /// Arabic digits and weeks from Saturday.
        case islamic
        /// Years in the 2500s, a 24-hour clock, weeks from Monday and a zone 45 minutes off the hour.
        case buddhist
        /// Months that aren't Gregorian ones, and a zone whose clocks change by half an hour.
        case hebrew

        var zone: String {
            switch self {
            case .islamic: "Asia/Riyadh"
            case .buddhist: "Asia/Kathmandu"
            case .hebrew: "Australia/Lord_Howe"
            }
        }

        var arguments: [String] {
            switch self {
            case .islamic: ["-AppleLocale", "en_SA@calendar=islamic-umalqura;fw=sat;numbers=arab"]
            case .buddhist:
                ["-AppleLocale", "en_TH@calendar=buddhist;fw=mon", "-AppleICUForce24HourTime", "YES"]
            case .hebrew: ["-AppleLocale", "en_IL@calendar=hebrew"]
            }
        }
    }

    override class var alwaysAnimated: Bool { true }

    private static let demoKeys = [
        "PIKOS_DEMO_SCOPE", "PIKOS_DEMO_PANE", "PIKOS_DEMO_SPAN", "PIKOS_DEMO_SWITCHER",
        "PIKOS_DEMO_QUICKADD", "PIKOS_DEMO_SEARCH", "PIKOS_DEMO_SETTINGS", "PIKOS_DEMO_OPEN",
        "PIKOS_DEMO_DRAG", "PIKOS_DEMO_TIPS", "PIKOS_DEMO_ERROR", "PIKOS_WITHOUT_COLOR",
    ]

    private var missed: [String] = []
    private var findings: [AuditFinding] = []

    override func setUp() async throws {
        try await super.setUp()
        continueAfterFailure = true
        launch(arguments: Self.region?.arguments ?? [])
        _ = app.buttons["Switch view"].firstMatch.exists(within: Self.timeout)
        settle(3)
    }

    override func tearDown() async throws {
        if !findings.isEmpty {
            let report = XCTAttachment(string: findings.map(\.description).joined(separator: "\n"))
            report.name = "accessibility"
            report.lifetime = .keepAlways
            add(report)
        }

        let unknown = findings.filter { KnownAuditIssue.covering($0) == nil }
        if !unknown.isEmpty {
            XCTFail(
                """
                the accessibility audit found what KnownAuditIssue doesn't list; fix it, or list it with why:
                \(unknown.map(\.description).joined(separator: "\n"))
                """)
        }

        if !missed.isEmpty {
            let note = XCTAttachment(string: missed.joined(separator: "\n"))
            note.name = "missed"
            note.lifetime = .keepAlways
            add(note)
            XCTFail("surfaces the tour couldn't reach: \(missed.joined(separator: "; "))")
        }
        try await super.tearDown()
    }

    // MARK: - Lists

    func test1Lists() {
        let section = "1 Lists"
        shot(section, 1, "Today")
        relaunch(["PIKOS_DEMO_SCOPE": "upcoming"])
        shot(section, 2, "Upcoming")
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        shot(section, 3, "Inbox")
        relaunch(["PIKOS_DEMO_SCOPE": "Projects"])
        shot(section, 4, "A folder")
        if tap(scrolledTo(buttonStarting("Completed (")), "completed toggle") {
            app.collectionViews.firstMatch.swipeUp()
            shot(section, 5, "A folder with its completed pages open")
        }

        relaunch(["PIKOS_DEMO_SWITCHER": "1"])
        shot(section, 6, "View switcher")
        let drawer = app.scrollViews.containing(.button, identifier: "New folder").firstMatch
        scroll(drawer, to: button("New folder"), clearOf: button("Trash"))
        if tap(button("New folder"), "new folder") {
            app.typeText("Errands")
            shot(section, 7, "New folder, named in place")
        }

        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        if tap(button("Sort"), "sort menu") {
            shot(section, 8, "Sort menu")
        }

        if selectTwo() { shot(section, 9, "Select mode") }
        if selectTwo(), tap(app.buttons["When"].firstMatch, "selection when") {
            shot(section, 10, "Select mode: When")
        }
        if selectTwo(), tap(app.buttons["Move to folder"].firstMatch, "selection move") {
            shot(section, 11, "Select mode: Move")
        }
        if selectTwo(), tap(deleteSelected, "selection delete") {
            shot(section, 12, "Select mode: Delete, with Undo and no confirmation")
        }

        relaunch()
        if let row = cell("Order FlexiSpot E7 frame") {
            row.swipeLeft()
            shot(section, 14, "Swipe left on a row")
            let folder = app.buttons["Folder"].firstMatch
            if folder.exists(within: 3) {
                folder.tap()
                shot(section, 13, "Folder, from a swipe")
            }
        }
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        if let row = cell("Book the car in for a service") {
            row.swipeLeft()
            shot(section, 15, "Swipe left on an undated Inbox row")
        }

        relaunch()
        if longPressRow("Order FlexiSpot E7 frame") {
            shot(section, 16, "Page menu (hold a row)")
            if tapMenuItem(app.buttons["When"].firstMatch, "when submenu") {
                shot(section, 17, "Page menu: When")
            }
        }
        relaunch()
        if longPressRow("Order FlexiSpot E7 frame"), tapMenuItem(app.buttons["Move to folder"].firstMatch, "move submenu") {
            shot(section, 18, "Page menu: Move to folder")
        }
        relaunch()
        if longPressRow("Order FlexiSpot E7 frame"), tapMenuItem(app.buttons["Rename"].firstMatch, "rename") {
            shot(section, 19, "Rename page")
        }
        relaunch()
        if longPressRow("Order FlexiSpot E7 frame"), tapMenuItem(app.buttons["Tags…"].firstMatch, "tags") {
            shot(section, 20, "Tags")
        }
        relaunch()
        if longPressRow("Order FlexiSpot E7 frame"), tapMenuItem(app.buttons["When"].firstMatch, "when submenu"),
            tapMenuItem(app.buttons["Pick a date…"].firstMatch, "pick a date")
        {
            if app.navigationBars["When"].firstMatch.exists(within: 5) {
                shot(section, 21, "When sheet")
            } else {
                missed.append("\(name): when sheet")
            }
        }
        relaunch()
        if longPressRow("Order FlexiSpot E7 frame"), tapMenuItem(app.buttons["Repeat…"].firstMatch, "repeat") {
            shot(section, 22, "Repeat")
        }
        relaunch()
        if longPressRow("Water the plants"), tapMenuItem(app.buttons["Repeat…"].firstMatch, "repeat on a repeating page") {
            app.swipeUp()
            shot(section, 23, "Repeat, on a page that repeats, with Ends")
        }

        // From the Inbox: Today has no day under it to hold a page over.
        relaunch(["PIKOS_DEMO_SCOPE": "inbox", "PIKOS_DEMO_DRAG": "Book the car in for a service"])
        settle(3)
        shot(section, 24, "Holding a page over the day")

        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        if tap(button("Select"), "select") {
            shot(section, 25, "Select mode in a hand-sorted list, with reorder handles")
        }

        relaunch()
        if tap(app.buttons["Move to today"].firstMatch, "move to today") {
            settle(1)
            shot(section, 26, "Notice with Undo")
        }

        relaunch(["PIKOS_WITHOUT_COLOR": "1"])
        shot(section, 27, "Today, with Differentiate Without Colour on")
    }

    // MARK: - Capture

    func test2QuickAdd() {
        let section = "2 Quick add"
        relaunch(["PIKOS_DEMO_QUICKADD": ""])
        shot(section, 1, "Quick add")
        relaunch(["PIKOS_DEMO_QUICKADD": "Call the dentist tomorrow at 3pm !high #health ~Personal"])
        shot(section, 2, "Quick add, a sentence read")
        let sentence = ["PIKOS_DEMO_QUICKADD": "Call the dentist tomorrow at 3pm !high #health ~Personal"]
        if tap(buttonStarting("When:"), "when chip") {
            shot(section, 3, "When menu")
        }
        relaunch(sentence)
        if tap(buttonStarting("Priority:"), "priority chip") {
            shot(section, 4, "Priority menu")
        }
        relaunch(sentence)
        if tap(buttonStarting("Folder:"), "folder chip") {
            shot(section, 5, "Folder menu")
        }
        relaunch()
        if tap(button("New page"), "new page from Today") {
            shot(section, 6, "Quick add opened from Today")
        }
        relaunch(["PIKOS_DEMO_SCOPE": "Projects"])
        if tap(button("New page"), "new page from a folder") {
            shot(section, 7, "Quick add opened from a folder")
        }
        relaunch(arguments: ["-PikosDetailGallery", "YES"])
        shot(section, 8, "Every detail's chip")
    }

    // MARK: - Calendar

    func test3Calendar() {
        let section = "3 Calendar"
        relaunch(["PIKOS_DEMO_PANE": "week"])
        shot(section, 1, "Day")
        relaunch(["PIKOS_DEMO_PANE": "week", "PIKOS_DEMO_SPAN": "threeDays"])
        shot(section, 2, "Three days")
        relaunch(["PIKOS_DEMO_PANE": "week", "PIKOS_DEMO_SPAN": "month"])
        shot(section, 4, "Month")

        relaunch(["PIKOS_DEMO_PANE": "week"])
        if tap(buttonStarting("Visible days"), "title") {
            shot(section, 5, "Title, opened into the span and a month")
        }

        relaunch(["PIKOS_DEMO_PANE": "week"])
        if longPressBlock("Call mom") {
            shot(section, 7, "Block menu (hold a block)")
        }
        relaunch(["PIKOS_DEMO_PANE": "week"])
        if longPressBlock("Water the plants") {
            shot(section, 8, "Repeating block menu")
            if tapMenuItem(app.buttons["Delete"].firstMatch, "delete") {
                if app.buttons["Delete this date"].firstMatch.exists(within: 5) {
                    shot(section, 9, "Delete a repeating page, asked which dates")
                } else {
                    missed.append("\(name): which dates to delete")
                }
            }
        }
        relaunch(["PIKOS_DEMO_PANE": "week"])
        if longPressBlock("Water the plants"), tapMenuItem(app.buttons["When"].firstMatch, "when"),
            tapMenuItem(app.buttons["Pick a time…"].firstMatch, "pick a time")
        {
            shot(section, 10, "Time, on one date of a series")
        }
    }

    // MARK: - Search

    func test4Search() {
        let section = "4 Search"
        relaunch(["PIKOS_DEMO_SEARCH": ""])
        shot(section, 1, "Search, nothing typed")
        relaunch(["PIKOS_DEMO_SEARCH": "desk"])
        settle(1)
        shot(section, 2, "Results")
        if tap(buttonStarting("Show completed"), "show completed") {
            settle(1)
            shot(section, 3, "Results with completed pages")
        }
        relaunch(["PIKOS_DEMO_SEARCH": "hom"])
        settle(1)
        shot(section, 4, "Completions as tokens")
        relaunch(["PIKOS_DEMO_SEARCH": ""])
        if tap(button("Projects"), "folder chip") {
            settle(1)
            shot(section, 5, "Narrowed to a folder")
        }
    }

    // MARK: - Editor

    func test5Editor() {
        let section = "5 Editor"
        let page = ["PIKOS_DEMO_OPEN": "Order FlexiSpot E7 frame"]
        relaunch(page)
        shot(section, 1, "Page")
        unfoldByline()
        if tap(buttonStarting("Folder:"), "folder chip") {
            shot(section, 2, "Folder menu")
        }
        relaunch(page)
        unfoldByline()
        if tap(buttonStarting("Priority:"), "priority chip") {
            shot(section, 3, "Priority menu")
        }
        relaunch(page)
        unfoldByline()
        if tap(buttonStarting("Reminders:"), "reminder chip") {
            shot(section, 4, "Reminder menu")
        }
        relaunch(page)
        unfoldByline()
        if tap(buttonStarting("Time:"), "time chip") {
            shot(section, 10, "Time, on the page's day")
        }
        relaunch(page)
        if tap(button("Page options"), "page options") {
            shot(section, 5, "Page options")
        }
        relaunch(page)
        if tap(button("Start timing this page"), "focus timer") {
            settle(2)
            shot(section, 6, "Focus timer running")
            _ = tap(button("Stop timing"), "stop timing")
        }

        relaunch(page)
        let document = app.webViews.firstMatch
        if document.exists(within: 10) {
            document.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap()
            settle(1.5)
            shot(section, 7, "Writing, with the formatting bar")
            if tap(button("More formatting"), "more formatting") {
                shot(section, 8, "More formatting")
                app.buttons["More formatting"].firstMatch.tap()
                settle(0.8)
            }
            if tap(button("Insert photo"), "insert photo") {
                settle(2)
                shot(section, 9, "Photo picker")
            }
        } else {
            missed.append("5 Editor: document webview")
        }
    }

    // MARK: - Settings, trash, folders

    func test6Settings() {
        let section = "6 Settings"
        relaunch(["PIKOS_DEMO_SETTINGS": "1"])
        shot(section, 1, "Settings")
        if tap(scrolledTo(button("Reset settings")), "reset") {
            shot(section, 2, "Reset settings")
        }

        // iCloud has no row here: the debug build the tour runs has no sync.
        for (number, page) in [(3, "Appearance"), (4, "Calendar"), (5, "Reminders"), (6, "New pages"), (7, "About")] {
            relaunch(["PIKOS_DEMO_SETTINGS": "1"])
            // In the list, since the calendar tab behind the sheet is also a button named Calendar.
            if tap(scrolledTo(app.collectionViews.buttons[page].firstMatch), page) {
                shot(section, number, page)
            }
        }

        relaunch(["PIKOS_DEMO_SETTINGS": "1"])
        if tap(button("Appearance"), "appearance"), tap(buttonStarting("Theme"), "theme picker") {
            shot(section, 8, "A settings picker")
        }

        relaunch(["PIKOS_DEMO_SETTINGS": "1"])
        if tap(scrolledTo(button("Your data")), "your data") {
            shot(section, 10, "Your data")
            app.collectionViews.firstMatch.swipeUp()
            settle(0.5)
            shot(section, 11, "Your data, the end")
            if tap(scrolledTo(button("Delete all data")), "delete all") {
                shot(section, 12, "Delete all data")
            }
        }

        relaunch(["PIKOS_DEMO_SETTINGS": "1"])
        if tap(scrolledTo(buttonStarting("Calendar accounts")), "calendars") {
            settle(1)
            shot(section, 13, "Calendar accounts")
            if tap(scrolledTo(button("Add calendar account")), "add account") {
                shot(section, 14, "Add a calendar account")
            }
        }

        relaunch(["PIKOS_DEMO_SETTINGS": "1"])
        if tap(scrolledTo(button("Your data")), "your data"), tap(scrolledTo(buttonStarting("Markdown")), "export markdown") {
            settle(3)
            shot(section, 15, "Export share sheet")
        }
    }

    func test7FoldersAndTrash() {
        let section = "7 Folders and trash"
        relaunch(["PIKOS_DEMO_SWITCHER": "1"])
        if tap(button("Edit"), "edit folders") {
            settle(1)
            shot(section, 1, "Folders")
        }
        relaunch(["PIKOS_DEMO_SWITCHER": "1"])
        if tap(button("Edit"), "edit folders"), tap(button("More for Work"), "folder menu"),
            tap(app.buttons["Color"].firstMatch, "color menu")
        {
            shot(section, 2, "Folder color")
        }
        relaunch(["PIKOS_DEMO_SWITCHER": "1"])
        if tap(button("Edit"), "edit folders"), tap(button("More for Work"), "folder menu") {
            shot(section, 3, "Folder menu")
        }
        relaunch(["PIKOS_DEMO_SWITCHER": "1"])
        if tap(button("Edit"), "edit folders"), tap(button("More for Work"), "folder menu") {
            if tap(app.buttons["Rename"].firstMatch, "rename folder") {
                shot(section, 5, "Rename folder, in place")
            }
        }

        relaunch()
        if longPressRow("Get 3 contractor quotes — kitchen") {
            if tapMenuItem(app.buttons["Delete"].firstMatch, "menu delete") {
                settle(1)
                relaunch(["PIKOS_DEMO_SWITCHER": "1"])
                if tap(button("Trash"), "trash") {
                    settle(1)
                    shot(section, 6, "Trash")
                    if let trashed = cell("Get 3 contractor quotes — kitchen") {
                        trashed.swipeLeft()
                        shot(section, 7, "Trash: swipe to restore or delete forever")
                    }
                }
            }
        }
    }

    // MARK: - First run

    func test8FirstRun() throws {
        let section = "8 First run"
        let fresh = FileManager.default.temporaryDirectory
            .appendingPathComponent("pikos-tour-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: fresh, withIntermediateDirectories: true)
        app.launchEnvironment["PIKOS_DEMO"] = nil
        app.launchEnvironment["PIKOS_WORKSPACE_DIRECTORY"] = fresh.path
        relaunch()
        shot(section, 1, "Today in a new workspace")
        relaunch(["PIKOS_DEMO_SWITCHER": "1"])
        shot(section, 2, "View switcher, with Start here")
        relaunch(["PIKOS_DEMO_SCOPE": "Start here"])
        shot(section, 3, "Start here, the pages a new workspace comes with")
        if tap(app.staticTexts["Welcome to Pikos"].firstMatch, "welcome page") {
            settle(1)
            shot(section, 4, "The welcome page")
        }
        relaunch(["PIKOS_DEMO_SCOPE": "Start here", "PIKOS_DEMO_TIPS": "1"])
        settle(2)
        shot(section, 5, "Tips")
    }

    // MARK: - Wide

    /// The sideways phone on a phone, the main screens in three panels on an iPad, each turned both ways.
    func test9Wide() {
        addTeardownBlock { @MainActor in XCUIDevice.shared.orientation = .portrait }
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        if isPad { tourThePad() } else { tourTheSidewaysPhone() }
    }

    private func tourThePad() {
        // The page ticked off is the last seeded, and a relaunch before it leaves the demo without the rest.
        if !buttonStarting("Completed (").exists(within: Self.timeout * 2) { missed.append("\(name): the whole demo") }
        settle(2)

        XCUIDevice.shared.orientation = .landscapeLeft
        padShots("iPad sideways", from: 1)
        XCUIDevice.shared.orientation = .portrait
        padShots("iPad upright", from: 21)
    }

    private func padShots(_ turned: String, from first: Int) {
        let section = "9 Wide"
        let screens: [(title: String, environment: [String: String])] = [
            ("Today", [:]),
            ("a folder", ["PIKOS_DEMO_SCOPE": "Projects"]),
            ("a page open", ["PIKOS_DEMO_OPEN": "Order FlexiSpot E7 frame"]),
            ("a day", ["PIKOS_DEMO_SPAN": "day"]),
            ("a month", ["PIKOS_DEMO_SPAN": "month"]),
            ("quick add", ["PIKOS_DEMO_QUICKADD": "Call the dentist tomorrow at 3pm !high #health ~Personal"]),
            ("search", ["PIKOS_DEMO_SEARCH": "desk"]),
            ("Settings", ["PIKOS_DEMO_SETTINGS": "1"]),
            ("the view switcher", ["PIKOS_DEMO_SWITCHER": "1"]),
        ]
        for (index, screen) in screens.enumerated() {
            relaunch(screen.environment)
            shot(section, first + index, "\(turned): \(screen.title)")
        }
    }

    private func tourTheSidewaysPhone() {
        let section = "9 Wide"
        XCUIDevice.shared.orientation = .landscapeLeft
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        shot(section, 1, "Sideways: the Inbox")
        relaunch()
        shot(section, 2, "Sideways: Today")
        if tap(buttonStarting("Visible days"), "calendar title") {
            shot(section, 3, "Sideways: the span choice")
        }
        relaunch(["PIKOS_DEMO_SWITCHER": "1"])
        shot(section, 4, "Sideways: the view switcher")
        relaunch()
        // The sideways list is a few rows tall, so the row is one that sorts first: overdue.
        if tap(app.collectionViews.staticTexts["Water the plants"].firstMatch, "row") {
            settle(1.5)
            shot(section, 5, "Sideways: a page open")
        }
        XCUIDevice.shared.orientation = .portrait
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        shot(section, 6, "Upright: the Inbox")
    }

    // MARK: - Widgets

    /// The app's debug widget gallery: each widget's real view at its family's size, since no test
    /// can reach a home screen. The lock screen is always dark.
    func test10Widgets() {
        let section = "10 Widgets"
        let boards = ["list", "now", "list-edge", "now-edge", "now-started", "placeholder", "empty"]
        for (index, board) in boards.enumerated() {
            relaunch(arguments: ["-PikosWidgetGallery", board])
            shot(section, index + 1, "Gallery: \(board), light")
            relaunch(arguments: ["-PikosWidgetGallery", board, "-PikosWidgetGalleryDark", "YES"])
            shot(section, index + 11, "Gallery: \(board), dark")
            relaunch(arguments: ["-PikosWidgetGallery", board, "-PikosWidgetGalleryTinted", "YES"])
            shot(section, index + 31, "Gallery: \(board), clear")
            relaunch(arguments: ["-PikosWidgetGallery", board] + Self.largestText)
            shot(section, index + 41, "Gallery: \(board), largest text")
        }
        relaunch(arguments: ["-PikosWidgetGallery", "lock"])
        shot(section, 21, "Gallery: lock screen")
        relaunch(arguments: ["-PikosWidgetGallery", "lock-edge"])
        shot(section, 23, "Gallery: lock screen, long titles and failures")
        relaunch(arguments: ["-PikosWidgetGallery", "lock-edge"] + Self.largestText)
        shot(section, 24, "Gallery: lock screen, long titles and failures, largest text")
        relaunch(["PIKOS_WITHOUT_COLOR": "1"], arguments: ["-PikosWidgetGallery", "list"])
        shot(section, 22, "Gallery: list, with Differentiate Without Colour on")
    }

    /// Save to Pikos over each kind of share, from the app's debug share gallery.
    func test21SaveToPikos() {
        let section = "21 Save to Pikos"
        for (index, share) in ["link", "text", "mixed", "long", "unreadable"].enumerated() {
            relaunch(arguments: ["-PikosShareGallery", share])
            shot(section, index + 1, "Save to Pikos: \(share)")
        }
    }

    // MARK: - Empty and error states

    func test11States() throws {
        let section = "11 States"
        relaunch(["PIKOS_DEMO_ERROR": "The page could not be saved. Try again."])
        shot(section, 1, "An error")

        let fresh = FileManager.default.temporaryDirectory
            .appendingPathComponent("pikos-tour-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: fresh, withIntermediateDirectories: true)
        app.launchEnvironment["PIKOS_DEMO"] = nil
        app.launchEnvironment["PIKOS_WORKSPACE_DIRECTORY"] = fresh.path
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        shot(section, 2, "An empty Inbox")
        relaunch(["PIKOS_DEMO_SCOPE": "upcoming"])
        shot(section, 3, "An empty Upcoming")
        relaunch(["PIKOS_DEMO_PANE": "week"])
        shot(section, 4, "An empty day")
        relaunch(["PIKOS_DEMO_PANE": "week", "PIKOS_DEMO_SPAN": "month"])
        shot(section, 5, "An empty month")
        relaunch(["PIKOS_DEMO_SEARCH": "zebra"])
        settle(1)
        shot(section, 6, "Search with no results")
        relaunch(["PIKOS_DEMO_SWITCHER": "1"])
        if tap(button("Trash"), "trash") {
            settle(1)
            shot(section, 7, "An empty trash")
        }
    }

    func test14ListStates() {
        let section = "14 List states"
        tourAListLoadingAndFailing(section)
        tourAListOfOne(section)
        tourFullLists(section)
    }

    private func tourAListLoadingAndFailing(_ section: String) {
        startOver()
        app.launchEnvironment["PIKOS_START_PAGES"] = #"{"pages": ["Order the paint today"], "folders": {"Garden": []}}"#
        relaunch(["PIKOS_DEMO_SCOPE": "Garden"])
        shot(section, 1, "An empty folder")

        app.terminate()
        do {
            try Data("20000".utf8).write(to: workspaceDirectory.appendingPathComponent("open-delay-ms.txt"))
        } catch {
            missed.append("\(name): a list loading: \(error)")
        }
        relaunch()
        shot(section, 2, "Today, while the workspace opens")

        _ = row(titled: "Order the paint").exists(within: Self.timeout)
        relaunch()
        alterWorkspace("ALTER TABLE pages RENAME TO pages_away")
        showView("Inbox")
        dismissTheFailure()
        shot(section, 3, "An Inbox that couldn't be read")
    }

    private func tourAListOfOne(_ section: String) {
        startOver()
        app.launchEnvironment["PIKOS_START_PAGES"] = #"{"pages": ["Order the paint"], "folders": {}}"#
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        shot(section, 4, "An Inbox of one page")
        if tap(app.buttons["Mark as done"].firstMatch, "the only page's checkbox"),
            tap(app.buttons["Completed (1)"].firstMatch, "completed")
        {
            shot(section, 5, "An Inbox with its only page finished")
        }
    }

    private func tourFullLists(_ section: String) {
        startOver()
        app.launchEnvironment["PIKOS_PERF_PAGES"] = "600"
        app.launchEnvironment["PIKOS_WINDOW_SIZE"] = "50"
        relaunch()
        wait(until: { self.pageId(titled: "Long page") != nil })
        app.terminate()
        let long = "Ask the contractor whether the kitchen can wait until the week after the wedding, and what moving "
            + "the date costs us if the countertops have already been cut to size"
        alterWorkspace("UPDATE pages SET title = '\(long)', subtitle = '\(long)' WHERE title IN ('Page 1', 'Page 2')")
        alterWorkspace("UPDATE pages SET scheduled_start = '\(storedDay(-2))' WHERE title = '\(long)' AND scheduled_start IS NOT NULL")
        alterWorkspace("UPDATE pages SET scheduled_start = '\(storedDay(-1))' WHERE scheduled_start IS NOT NULL AND title LIKE 'Page %1'")
        alterWorkspace("UPDATE pages SET scheduled_start = '\(storedDay(0))' WHERE scheduled_start IS NOT NULL AND title LIKE 'Page %3'")
        alterWorkspace("UPDATE folders SET name = '\(long)' WHERE name = 'Projects'")

        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        shot(section, 6, "An Inbox of a hundred pages")
        relaunch()
        shot(section, 7, "Today, with a long way to catch up")
        relaunch(["PIKOS_DEMO_SCOPE": "upcoming"])
        shot(section, 8, "A full Upcoming")
        relaunch(["PIKOS_DEMO_SCOPE": long])
        shot(section, 9, "A folder with a very long name")
        relaunch(["PIKOS_DEMO_SWITCHER": "1"])
        shot(section, 10, "The switcher over full lists")
    }

    func test15CalendarStates() {
        let section = "15 Calendar states"
        tourACalendarOfNothing(section)
        tourACalendarLoadingAndFailing(section)
    }

    func test16FullCalendar() {
        tourAFullCalendar("16 Full calendar")
    }

    private func tourACalendarOfNothing(_ section: String) {
        startOver()
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        shot(section, 1, "Up next with nothing")
        relaunch(["PIKOS_DEMO_PANE": "week"])
        shot(section, 2, "An empty day")
        relaunch(["PIKOS_DEMO_PANE": "week", "PIKOS_DEMO_SPAN": "threeDays"])
        shot(section, 3, "Three empty days")
        relaunch(["PIKOS_DEMO_PANE": "week", "PIKOS_DEMO_SPAN": "month"])
        shot(section, 4, "An empty month")
    }

    private func tourACalendarLoadingAndFailing(_ section: String) {
        startOver()
        app.launchEnvironment["PIKOS_START_PAGES"] = #"{"pages": ["Order the paint", "Call the plumber today", "Standup every day at 9am"], "folders": {}}"#
        relaunch()
        app.terminate()
        let delay = workspaceDirectory.appendingPathComponent("open-delay-ms.txt")
        do {
            try Data("20000".utf8).write(to: delay)
        } catch {
            missed.append("\(name): a calendar loading: \(error)")
        }
        relaunch()
        showView("Inbox")
        shot(section, 5, "Up next, while the workspace opens")
        app.buttons["Calendar"].firstMatch.tap()
        shot(section, 6, "A day, while the workspace opens")

        _ = buttonStarting("Call the plumber").exists(within: Self.timeout)
        relaunch(["PIKOS_DEMO_PANE": "week"])
        alterWorkspace("ALTER TABLE pages RENAME TO pages_away")
        app.buttons["Next"].firstMatch.tap()
        dismissTheFailure()
        shot(section, 7, "A day that couldn't be read")
        app.terminate()

        alterWorkspace("ALTER TABLE pages_away RENAME TO pages")
        alterWorkspace("ALTER TABLE page_schedules RENAME TO page_schedules_away")
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        dismissTheFailure()
        shot(section, 8, "Up next that couldn't be read")
    }

    private func tourAFullCalendar(_ section: String) {
        startOver()
        let long = "Ask the contractor whether the kitchen can be finished before the wedding"
        let allDay = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen"].map { "Errand \($0) today" }
        let timed = ["8am", "9am", "11am", "12pm", "1pm", "2pm", "3pm", "4pm", "8pm"].map { "Meeting today \($0)" }
        let together = ["Ana", "Ben", "Cam", "Dee", "Eli", "Fay"].map { "\($0) calls today 10am-11am" }
        let titled = ["\(long) today", "\(long) today 9am-10am", "\(long) tomorrow 7am"]
        let all = ["Order the paint"] + titled + allDay + timed + together
        do {
            let pages = String(decoding: try JSONEncoder().encode(all), as: UTF8.self)
            app.launchEnvironment["PIKOS_START_PAGES"] = "{\"pages\": \(pages), \"folders\": {}}"
        } catch {
            missed.append("\(name): a full calendar: \(error)")
        }

        relaunch()
        wait(until: { self.pageId(titled: "Fay calls") != nil })
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        shot(section, 1, "Up next on a packed day")
        relaunch(["PIKOS_DEMO_PANE": "week"])
        shot(section, 2, "A packed day")
        if tap(buttonStarting("Show "), "the rest of the all-day pages") {
            shot(section, 3, "A packed day, every all-day page shown")
        }
        relaunch(["PIKOS_DEMO_PANE": "week", "PIKOS_DEMO_SPAN": "threeDays"])
        shot(section, 4, "Three packed days")
        relaunch(["PIKOS_DEMO_PANE": "week", "PIKOS_DEMO_SPAN": "month"])
        shot(section, 5, "A month with a packed day")

        app.terminate()
        alterWorkspace("UPDATE pages SET status = 'done' WHERE length(scheduled_start) > 10 AND scheduled_start LIKE '\(storedDay(0))%'")
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        shot(section, 6, "Up next with only all-day pages left")
        app.terminate()
        alterWorkspace("UPDATE pages SET status = 'done' WHERE scheduled_start = '\(storedDay(0))'")
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        shot(section, 7, "Up next with today finished")
    }

    func test17PageStates() throws {
        let section = "17 Page states"
        tourANewPage(section)
        try tourAPageLoadingAndFailing(section)
        tourAPageGoneOrMissingItsPhoto(section)
        tourAVeryLongPage(section)
    }

    private func tourANewPage(_ section: String) {
        startOver()
        app.launchEnvironment["PIKOS_START_PAGES"] = #"{"pages": ["Order the paint"], "folders": {}}"#
        relaunch(["PIKOS_DEMO_OPEN": "Order the paint"])
        shot(section, 1, "A page with nothing in it")
    }

    private func tourAPageLoadingAndFailing(_ section: String) throws {
        let id = try XCTUnwrap(pageId(titled: "Order the paint"))
        let link = try XCTUnwrap(URL(string: "pikos://page/\(id)"))
        app.terminate()
        try Data("25000".utf8).write(to: workspaceDirectory.appendingPathComponent("open-delay-ms.txt"))
        relaunch()
        XCUIDevice.shared.system.open(link)
        settle(2)
        shot(section, 2, "A page, while the workspace opens")

        _ = textInput("Title").exists(within: Self.timeout)
        relaunch()
        alterWorkspace("ALTER TABLE page_chunks RENAME TO page_chunks_away")
        XCUIDevice.shared.system.open(link)
        dismissTheFailure()
        shot(section, 3, "A page that couldn't be read")
        app.terminate()

        alterWorkspace("ALTER TABLE page_chunks_away RENAME TO page_chunks")
        relaunch()
        XCUIDevice.shared.system.open(try XCTUnwrap(URL(string: "pikos://page/00000000-0000-4000-8000-000000000000")))
        shot(section, 4, "A page deleted for good")
    }

    private func tourAPageGoneOrMissingItsPhoto(_ section: String) {
        let page = ["PIKOS_DEMO_OPEN": "Order the paint"]
        app.terminate()
        showMissingPhoto(inPage: "Order the paint")
        relaunch(page)
        shot(section, 5, "A photo that isn't on this phone")
        alterWhileAway("UPDATE pages SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE title = 'Order the paint'")
        settle(1)
        shot(section, 6, "A page in the Trash")
    }

    private func tourAVeryLongPage(_ section: String) {
        startOver()
        app.launchEnvironment["PIKOS_PERF_PAGES"] = "20"
        relaunch()
        wait(until: { self.pageId(titled: "Long page") != nil })
        app.terminate()
        let long = "Ask the contractor whether the kitchen can wait until the week after the wedding, and what moving "
            + "the date costs us if the countertops have already been cut to size and the floor is still drying"
        alterWorkspace("UPDATE pages SET title = '\(long)', subtitle = '\(long)' WHERE title = 'Long page'")
        relaunch(["PIKOS_DEMO_OPEN": long])
        shot(section, 7, "A very long title over a very long page")
        app.webViews.firstMatch.swipeUp()
        shot(section, 8, "A very long page, scrolled")
        app.webViews.firstMatch.tap()
        settle(1)
        shot(section, 9, "A very long page, writing")
    }

    func test18CaptureStates() {
        let section = "18 Capture states"
        tourQuickAddStates(section)
        tourAPageOnEachKindOfDate(section)
        tourSheetsThatFail(section)
    }

    private static let manyTags = (1...30).map { "errand-\($0)" } + ["a-tag-somebody-wrote-as-a-whole-sentence-about-the-kitchen"]
    private static let longLine = "Ask the contractor whether the kitchen can wait until the week after the wedding, "
        + "and what moving the date costs us if the countertops have already been cut to size "

    private func tourQuickAddStates(_ section: String) {
        startOver()
        relaunch(["PIKOS_DEMO_QUICKADD": Self.longLine + "tomorrow at 3pm !high every week #home"])
        shot(section, 1, "Quick add, a long sentence")
        relaunch(["PIKOS_DEMO_QUICKADD": "Call the dentist ~Nowhere on the 45th of Marchuary !soon"])
        shot(section, 2, "Quick add, words it can't read")
        relaunch(["PIKOS_DEMO_QUICKADD": "Pay rent tomorrow 9am remind 10m // from the joint account"])
        shot(section, 3, "Quick add, a reminder and a note")
        relaunch(["PIKOS_DEMO_QUICKADD": "Pack " + Self.manyTags.prefix(12).map { "#\($0)" }.joined(separator: " ")])
        shot(section, 4, "Quick add, many tags")

        relaunch(["PIKOS_DEMO_QUICKADD": "Order the paint today"])
        alterWorkspace("CREATE TRIGGER refuse BEFORE INSERT ON pages BEGIN SELECT RAISE(ABORT, 'refused'); END")
        if tap(button("Add"), "add") {
            shot(section, 5, "Quick add, a save that fails")
            dismissTheFailure()
            shot(section, 6, "Quick add, after a save that failed")
        }
        alterWorkspace("DROP TRIGGER refuse")

        app.terminate()
        do {
            try Data("20000".utf8).write(to: workspaceDirectory.appendingPathComponent("open-delay-ms.txt"))
        } catch {
            missed.append("\(name): quick add while opening: \(error)")
        }
        relaunch()
        if tap(button("New page"), "new page while the workspace opens") {
            shot(section, 26, "Quick add, while the workspace opens")
        }
    }

    private func tourAPageOnEachKindOfDate(_ section: String) {
        startOver()
        app.launchEnvironment["PIKOS_START_PAGES"] =
            #"{"pages": ["Order the paint", "Pay rent today", "Call mom today 3pm-4pm", "Standup every weekday 9am"], "folders": {}}"#
        relaunch()
        wait(until: { self.pageId(titled: "Standup") != nil })

        openDetail("Order the paint", "Tags:")
        shot(section, 7, "Tags, with none anywhere")
        openDetail("Order the paint", "Repeat:")
        shot(section, 8, "Repeat, on a page with no date")
        openDetail("Pay rent", "When:")
        shot(section, 9, "When, an all-day page")
        openDetail("Pay rent", "Add time")
        shot(section, 10, "Time, an all-day page")
        openDetail("Call mom", "When:")
        shot(section, 11, "When, a timed page")
        let line = app.textFields["Type a date"].firstMatch
        if tap(line, "the date line") {
            line.typeText("nonsense")
            shot(section, 12, "When, words that aren't a date")
        }
        openDetail("Call mom", "Time:")
        shot(section, 13, "Time, a timed page")
        openDetail("Standup", "Repeat:")
        shot(section, 14, "Repeat, a weekday repeat")
        if tap(scrolledTo(button("Custom…")), "custom repeat") {
            app.collectionViews.firstMatch.swipeUp()
            shot(section, 15, "Repeat, custom")
        }
        openDetail("Call mom", "Reminders:")
        shot(section, 16, "Reminders, a timed page")
        openDetail("Pay rent", "Reminders:")
        shot(section, 17, "Reminders, an all-day page")

        app.terminate()
        let tags = Self.manyTags.map { "\"\($0)\"" }.joined(separator: ",")
        alterWorkspace("UPDATE pages SET tags = '[\(tags)]' WHERE title IN ('Pay rent', 'Call mom')")
        openDetail("Pay rent", "Tags:")
        shot(section, 18, "Tags, on a page with many")
        openDetail("Order the paint", "Tags:")
        shot(section, 19, "Tags, with many to choose from")
    }

    private func tourSheetsThatFail(_ section: String) {
        openDetail("Order the paint", "Tags:")
        alterWorkspace("CREATE TRIGGER refuse BEFORE UPDATE ON pages BEGIN SELECT RAISE(ABORT, 'refused'); END")
        if tap(buttonStarting("Add errand-"), "a tag to add") {
            shot(section, 20, "Tags, a tag that can't be saved")
            dismissTheFailure()
            shot(section, 21, "Tags, after a tag that couldn't be saved")
        }
        alterWorkspace("DROP TRIGGER refuse")

        relaunch(["PIKOS_DEMO_OPEN": "Standup"])
        unfoldByline()
        alterWorkspace("ALTER TABLE page_recurrence_rules RENAME TO rules_away")
        if tap(buttonStarting("Repeat:"), "repeat chip") {
            shot(section, 22, "Repeat, that can't be read")
            dismissTheFailure()
            shot(section, 23, "Repeat, after it couldn't be read")
        }
        alterWorkspace("ALTER TABLE rules_away RENAME TO page_recurrence_rules")

        relaunch(["PIKOS_DEMO_OPEN": "Call mom"])
        unfoldByline()
        alterWorkspace("ALTER TABLE page_schedules RENAME TO page_schedules_away")
        if tap(buttonStarting("Time:"), "time chip") {
            shot(section, 24, "Time, over a day that can't be read")
            dismissTheFailure()
            shot(section, 25, "Time, after its day couldn't be read")
        }
        alterWorkspace("ALTER TABLE page_schedules_away RENAME TO page_schedules")
    }

    func test19SearchAndTrashStates() throws {
        let section = "19 Search and trash states"
        try tourSearchLoadingAndFailing(section)
        tourAFullSearch(section)
        tourTheTrash(section)
    }

    private func tourSearchLoadingAndFailing(_ section: String) throws {
        startOver()
        app.launchEnvironment["PIKOS_START_PAGES"] = #"{"pages": ["Order the paint"], "folders": {}}"#
        relaunch(["PIKOS_DEMO_SEARCH": ""])
        shot(section, 1, "Search, with nothing opened yet")
        relaunch(["PIKOS_DEMO_SEARCH": "zebra"])
        shot(section, 2, "Search, nothing found")
        relaunch(["PIKOS_DEMO_SEARCH": "q"])
        shot(section, 3, "Search, one letter")

        app.terminate()
        try Data("20000".utf8).write(to: workspaceDirectory.appendingPathComponent("open-delay-ms.txt"))
        relaunch()
        if tap(button("Search"), "search while the workspace opens") {
            shot(section, 4, "Search, while the workspace opens")
            _ = button("tutorial").exists(within: Self.timeout)
        }

        relaunch(["PIKOS_DEMO_SEARCH": ""])
        alterWorkspace("ALTER TABLE pages RENAME TO pages_away")
        app.searchFields.firstMatch.typeText("paint")
        dismissTheFailure()
        shot(section, 5, "Search, after it couldn't be read")
        alterWorkspace("ALTER TABLE pages_away RENAME TO pages")
    }

    private func tourAFullSearch(_ section: String) {
        startOver()
        app.launchEnvironment["PIKOS_PERF_PAGES"] = "600"
        relaunch()
        wait(until: { self.pageId(titled: "Long page") != nil })
        app.terminate()
        alterWorkspace("UPDATE pages SET title = '\(Self.longLine)', subtitle = '\(Self.longLine)' WHERE title IN ('Page 1', 'Page 2')")

        relaunch(["PIKOS_DEMO_SEARCH": "page"])
        shot(section, 6, "Search, hundreds found")
        for _ in 0..<12 { app.collectionViews.firstMatch.swipeUp(velocity: .fast) }
        shot(section, 7, "Search, the end of hundreds found")
        relaunch(["PIKOS_DEMO_SEARCH": "contractor"])
        shot(section, 8, "Search, the longest titles")
    }

    private func tourTheTrash(_ section: String) {
        let trash = {
            self.relaunch(["PIKOS_DEMO_SWITCHER": "1"])
            _ = self.tap(self.button("Trash"), "trash")
        }
        app.terminate()
        alterWorkspace("UPDATE pages SET deleted_at = '\(storedDay(-3))T09:00:00Z' WHERE rowid % 2 = 0")
        trash()
        shot(section, 9, "A full trash")
        if tap(button("Empty trash…"), "empty trash") {
            shot(section, 10, "Empty the trash?")
        }
        trash()
        app.collectionViews.cells.element(boundBy: 1).swipeLeft()
        if tap(button("Delete forever"), "delete forever") {
            shot(section, 13, "Delete one page forever?")
        }

        app.terminate()
        alterWorkspace("UPDATE pages SET deleted_at = NULL")
        trash()
        shot(section, 11, "An empty trash, over full lists")

        relaunch(["PIKOS_DEMO_SWITCHER": "1"])
        alterWorkspace("ALTER TABLE pages RENAME TO pages_away")
        if tap(button("Trash"), "trash") {
            dismissTheFailure()
            shot(section, 12, "A trash that couldn't be read")
        }
    }

    func test20SettingsStates() throws {
        let section = "20 Settings states"
        tourSyncStopped(section)
        try tourConnectingACalendar(section)
        tourCalendarAccountsInTrouble(section)
    }

    private func tourSyncStopped(_ section: String) {
        startOver()
        for (number, stop) in [(1, "storage"), (3, "account")] {
            app.launchEnvironment["PIKOS_SYNC_STOPPED"] = stop
            relaunch(["PIKOS_DEMO_SETTINGS": "1"])
            shot(section, number, "Settings, sync stopped: \(stop)")
            if tap(scrolledTo(buttonStarting("iCloud")), "iCloud") {
                shot(section, number + 1, "iCloud, sync stopped: \(stop)")
            }
        }
        app.launchEnvironment["PIKOS_SYNC_STOPPED"] = nil

        app.launchEnvironment["PIKOS_UNSENT"] = "sending 1284"
        relaunch(["PIKOS_DEMO_SETTINGS": "1"])
        if tap(scrolledTo(button("Your data")), "your data") {
            _ = scrolledTo(button("Delete all data"))
            shot(section, 16, "Your data, while changes are sent")
        }
        app.launchEnvironment["PIKOS_UNSENT"] = nil
    }

    private func tourConnectingACalendar(_ section: String) throws {
        let server = try CalendarServer(answering: .calendarsOnly(["Home", "Work"]))
        defer { server.stop() }

        openCalendarAccounts()
        shot(section, 5, "Calendar accounts, none")
        if tap(scrolledTo(button("Add calendar account")), "add account"),
            tap(app.staticTexts["Other calendar"].firstMatch, "other calendar")
        {
            shot(section, 6, "Another calendar, nothing typed")
            connect(to: "http://127.0.0.1:9")
            shot(section, 7, "A calendar that can't connect")
            dismissTheFailure()
            shot(section, 8, "The form after it couldn't connect")
        }

        openCalendarAccounts()
        if tap(scrolledTo(button("Add calendar account")), "add account"),
            tap(app.staticTexts["Other calendar"].firstMatch, "other calendar")
        {
            connect(to: server.address)
            // Opened again, since iOS now offers to save the password over the whole screen.
            openCalendarAccounts()
            shot(section, 9, "Calendar accounts, just connected")
        }
        if tap(app.switches["Home"].switches.firstMatch, "home's switch") {
            shot(section, 10, "A first sync, just started")
            settle(5)
            shot(section, 11, "A first sync, still going")
        }
    }

    private func connect(to address: String) {
        let url = app.textFields.firstMatch
        guard tap(url, "server address") else { return }

        url.typeText(address)
        app.textFields["Username"].firstMatch.tap()
        app.textFields["Username"].firstMatch.typeText("ada")
        for _ in 0..<4 where !app.secureTextFields["App password"].firstMatch.exists { app.swipeUp(velocity: .slow) }
        app.secureTextFields["App password"].firstMatch.tap()
        app.secureTextFields["App password"].firstMatch.typeText("secret")
        app.buttons["Connect"].firstMatch.tap()
        settle(2)
    }

    private func tourCalendarAccountsInTrouble(_ section: String) {
        startOver()
        relaunch()
        alterWorkspace("ALTER TABLE sync_account RENAME TO sync_account_away")
        openSettings()
        if tap(scrolledTo(buttonStarting("Calendar accounts")), "calendar accounts") {
            dismissTheFailure()
            shot(section, 12, "Calendar accounts that couldn't be read")
        }

        app.terminate()
        alterWorkspace("ALTER TABLE sync_account_away RENAME TO sync_account")
        let made = "'2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'"
        alterWorkspace(
            """
            INSERT INTO sync_account (id, provider, display_name, auth_kind, reconnect_needed, created_at, updated_at)
            VALUES ('refused', 'caldav', 'ada.lovelace@fastmail.com · https://caldav.fastmail.com/dav/calendars/', 'basic', 1, \(made)),
                   ('bare', 'caldav', 'Nextcloud', 'basic', 0, \(made));
            INSERT INTO sync_calendar (id, account_id, calendar_id, display_name, enabled, last_synced_at, created_at, updated_at)
            VALUES ('a', 'refused', 'a', 'Meetings', 1, '\(storedDay(-2))T09:00:00Z', \(made)),
                   ('b', 'refused', 'b', 'Birthdays of everyone in the family and the neighbours on both sides', 0, NULL, \(made))
            """)
        openCalendarAccounts()
        shot(section, 13, "Calendar accounts, a password refused")
        app.collectionViews.firstMatch.swipeUp()
        shot(section, 14, "Calendar accounts, one with no calendars")

        relaunch(["PIKOS_DEMO_SETTINGS": "1"])
        shot(section, 15, "Settings, over accounts in trouble")
    }

    private func openCalendarAccounts() {
        relaunch(["PIKOS_DEMO_SETTINGS": "1"])
        _ = tap(scrolledTo(buttonStarting("Calendar accounts")), "calendar accounts")
    }

    /// Opens the page afresh and taps the detail whose chip starts with `chip`.
    private func openDetail(_ page: String, _ chip: String) {
        relaunch(["PIKOS_DEMO_OPEN": page])
        unfoldByline()
        let detail = buttonStarting(chip)
        let first = buttonStarting("Folder:").frame
        // At the largest text the details scroll in a box of their own.
        for _ in 0..<5 where !(detail.exists && detail.isHittable) {
            TouchPath(stops: [
                .init(point: CGPoint(x: first.midX, y: first.midY + 60), hold: 0),
                .init(point: CGPoint(x: first.midX, y: first.midY - 60), hold: 0.1),
            ]).perform()
            settle(0.6)
        }
        _ = tap(detail, "\(chip) of \(page)")
    }

    /// An empty workspace directory, for the next launch to fill.
    private func startOver() {
        app.terminate()
        for key in ["PIKOS_DEMO", "PIKOS_START_PAGES", "PIKOS_PERF_PAGES"] { app.launchEnvironment[key] = nil }
        app.launchEnvironment["PIKOS_WORKSPACE_DIRECTORY"] = workspaceDirectory.path
        do {
            for file in try FileManager.default.contentsOfDirectory(at: workspaceDirectory, includingPropertiesForKeys: nil) {
                try FileManager.default.removeItem(at: file)
            }
        } catch {
            missed.append("\(name): an empty workspace: \(error)")
        }
    }

    // MARK: - The main screens, for a second appearance or text size

    /// One shot of each screen a person spends time on. Run on its own after switching the
    /// simulator to dark, or to the largest text size, to see those without the whole tour.
    func test12Essentials() {
        let section = "12 Essentials"
        shot(section, 1, "Today")
        relaunch(["PIKOS_DEMO_SCOPE": "inbox"])
        shot(section, 2, "Inbox")
        relaunch(["PIKOS_DEMO_SCOPE": "Projects"])
        shot(section, 3, "A folder")
        relaunch(["PIKOS_DEMO_SCOPE": "upcoming"])
        shot(section, 4, "Upcoming")
        relaunch(["PIKOS_DEMO_SWITCHER": "1"])
        shot(section, 5, "View switcher")
        relaunch(["PIKOS_DEMO_PANE": "week"])
        shot(section, 6, "Day")
        relaunch(["PIKOS_DEMO_PANE": "week", "PIKOS_DEMO_SPAN": "threeDays"])
        shot(section, 7, "Three days")
        relaunch(["PIKOS_DEMO_PANE": "week", "PIKOS_DEMO_SPAN": "month"])
        shot(section, 8, "Month")
        relaunch(["PIKOS_DEMO_QUICKADD": "Call the dentist tomorrow at 3pm !high #health ~Personal"])
        shot(section, 9, "Quick add")
        relaunch(["PIKOS_DEMO_SEARCH": "desk"])
        settle(1)
        shot(section, 10, "Search results")
        relaunch(["PIKOS_DEMO_OPEN": "Order FlexiSpot E7 frame"])
        shot(section, 11, "Page")
        relaunch(["PIKOS_DEMO_SETTINGS": "1"])
        shot(section, 12, "Settings")
        relaunch()
        if longPressRow("Order FlexiSpot E7 frame") {
            shot(section, 13, "Page menu")
        }
        relaunch()
        if tap(app.buttons["Move to today"].firstMatch, "move to today") {
            settle(1)
            shot(section, 14, "Notice")
        }
    }

    // MARK: - Writing space

    /// Each screen where a person types, with the keyboard up, and how many points the text has
    /// between the top of where it is typed and the first thing that is not the text: the keyboard,
    /// the formatting bar, or a control below the field.
    func test13Writing() {
        let section = "13 Writing"
        var lines: [String] = []
        let page = ["PIKOS_DEMO_OPEN": "Order FlexiSpot E7 frame"]

        relaunch(page)
        let document = app.webViews.firstMatch
        if document.exists(within: 10) {
            document.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            settle(1.5)
            shot(section, 1, "The document")
            let bar = app.buttons["More formatting"].firstMatch
            let bottom = bar.exists ? bar.frame.minY : keyboardTop()
            lines.append(measure("document", top: document.frame.minY, bottom: bottom))
        }

        relaunch(page)
        let title = textInput("Title")
        if tap(title, "title") {
            settle(1)
            shot(section, 2, "The title")
            lines.append(measure("title", top: title.frame.minY, bottom: keyboardTop()))
        }

        relaunch(page)
        let subtitle = textInput("Subtitle")
        if tap(subtitle, "subtitle") {
            settle(1)
            shot(section, 3, "The subtitle")
            lines.append(measure("subtitle", top: subtitle.frame.minY, bottom: keyboardTop()))
        }

        // The empty sheet's hint sits where it would sit under a sentence, so its top is where the
        // sentence stopped while the hint stayed up.
        relaunch(["PIKOS_DEMO_QUICKADD": ""])
        let emptyHint = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Type a date")).firstMatch
        let hintTop = emptyHint.exists(within: 8) ? emptyHint.frame.minY : nil

        // A sentence typed: the chips under it move down as it grows, and whatever sits fixed above the
        // keyboard is where it stops.
        relaunch(["PIKOS_DEMO_QUICKADD": "Call the dentist tomorrow at 3pm !high #health"])
        let line = textInput("What needs doing?")
        if line.exists(within: 8) {
            settle(1)
            shot(section, 4, "Quick add")
            let chip = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "When")).firstMatch
            let chips = chip.exists ? chip.frame.maxY + 12 - line.frame.maxY : 0
            let hint = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Type a date")).firstMatch
            let limit = hint.exists ? hint.frame.minY : keyboardTop()
            lines.append(measure("quick add", top: line.frame.minY, bottom: limit - chips))
            if let hintTop {
                lines.append(measure("quick add, were the hint kept", top: line.frame.minY, bottom: hintTop - chips))
            }
        }

        relaunch()
        if longPressRow("Order FlexiSpot E7 frame"), tapMenuItem(app.buttons["Rename"].firstMatch, "rename") {
            settle(1)
            shot(section, 5, "Rename")
            let field = app.alerts.textFields.firstMatch
            lines.append(measure("rename", top: field.frame.minY, bottom: field.frame.maxY))
        }

        let note = XCTAttachment(string: lines.joined(separator: "\n"))
        note.name = "\(section)|00|measurements"
        note.lifetime = .keepAlways
        add(note)
    }

    private func keyboardTop() -> CGFloat {
        let keyboard = app.keyboards.firstMatch
        return keyboard.exists ? keyboard.frame.minY : app.frame.maxY
    }

    private func measure(_ name: String, top: CGFloat, bottom: CGFloat) -> String {
        "\(name): \(Int((bottom - top).rounded()))pt (from y \(Int(top)) to y \(Int(bottom)))"
    }

    // MARK: - Helpers

    private func shot(_ section: String, _ order: Int, _ title: String) {
        settle(0.8)
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = "\(section)|\(String(format: "%02d", order))|\(title)"
        attachment.lifetime = .keepAlways
        add(attachment)
        audit(title)
    }

    /// Text size and clipping are left to the large-text tour a person reads, since the audit's own
    /// check of them resizes text in place and reports every fixed-size calendar label.
    private static let auditTypes = XCUIAccessibilityAuditType.all.subtracting([.dynamicType, .textClipped])

    /// Notes what the system audit finds on the surface on screen. An alert
    /// or action sheet is skipped: the audit resizes its text whatever types it is given, and on an
    /// alert that crashes UIKit itself (an index out of range in the alert's flow layout), taking
    /// the rest of the tour with it. Both are the system's own views.
    private func audit(_ surface: String) {
        let isSystemDialog = app.alerts.firstMatch.exists || app.sheets.firstMatch.exists
        guard !isSystemDialog else { return }

        do {
            try app.performAccessibilityAudit(for: Self.auditTypes) { issue in
                self.findings.append(
                    AuditFinding(
                        surface: surface, type: issue.auditType, issue: issue.compactDescription,
                        element: try? issue.element?.snapshot()))
                return true
            }
        } catch {
            missed.append("\(name): the accessibility audit of \(surface): \(error)")
        }
    }

    private func settle(_ seconds: TimeInterval) {
        Thread.sleep(forTimeInterval: seconds)
    }

    private func relaunch(_ environment: [String: String] = [:], arguments: [String] = []) {
        app.terminate()
        for key in Self.demoKeys { app.launchEnvironment[key] = nil }
        for (key, value) in environment { app.launchEnvironment[key] = value }
        app.launchArguments = arguments + (Self.region?.arguments ?? [])
        app.launch()
        _ = app.wait(for: .runningForeground, timeout: Self.timeout)
        settle(3.5)
    }

    @discardableResult
    private func tap(_ element: XCUIElement, _ what: String) -> Bool {
        guard element.exists(within: 8) else {
            missed.append("\(name): \(what)")
            return false
        }
        element.tap()
        settle(0.8)
        return true
    }

    /// `tap` for an item in a menu that `longPressRow` or `longPressBlock` opened.
    @discardableResult
    private func tapMenuItem(_ item: XCUIElement, _ what: String) -> Bool {
        scrollTheMenu(to: item)
        guard tapInMenu(item, timeout: 8) else {
            missed.append("\(name): \(what)")
            return false
        }
        settle(0.8)
        return true
    }

    private func unfoldByline() {
        let more = button("More")
        if more.exists { more.tap() }
    }

    /// Scrolls only a menu too long to show the item, since a drag across one that fits chooses from it.
    /// At the largest text sizes a menu shows about four items and has no element for the rest. One that
    /// long covers the middle of the screen, so the drag starts there.
    private func scrollTheMenu(to item: XCUIElement) {
        let middle = CGPoint(x: app.frame.midX, y: app.frame.midY)
        // iOS keeps a menu about 50 points off the foot of the screen, and an item with only its top
        // edge showing above that still counts as hittable.
        let lowestTap = app.frame.maxY - 54
        for _ in 0..<6 where !(item.exists(within: 2) && item.isHittable && item.frame.midY < lowestTap) {
            TouchPath(stops: [
                .init(point: middle, hold: 0),
                .init(point: CGPoint(x: middle.x, y: middle.y - 200), hold: 0.1),
            ]).perform()
            settle(0.6)
        }
    }

    private func button(_ label: String) -> XCUIElement {
        app.buttons[label].firstMatch
    }

    private func buttonStarting(_ prefix: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
    }

    /// "Delete 2 pages", whichever digits the 2 is in.
    private var deleteSelected: XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Delete ' AND label ENDSWITH ' pages'")).firstMatch
    }

    private func cell(_ title: String) -> XCUIElement? {
        let row = app.collectionViews.cells.containing(.staticText, identifier: title).firstMatch
        scrollTheList(to: app.collectionViews.staticTexts[title].firstMatch)
        guard row.exists(within: 8) else {
            missed.append("\(name): row \(title)")
            return nil
        }
        return row
    }

    private func tapRow(_ title: String) {
        cell(title)?.tap()
    }

    private func longPressRow(_ title: String) -> Bool {
        let text = app.collectionViews.staticTexts[title].firstMatch
        scrollTheList(to: text)
        guard text.exists(within: 8) else {
            missed.append("\(name): hold row \(title)")
            return false
        }
        holdForMenu(text)
        guard app.buttons["Complete"].firstMatch.exists(within: 5) else {
            missed.append("\(name): menu of row \(title)")
            return false
        }
        settle(0.8)
        return true
    }

    private func scrollTheList(to text: XCUIElement) {
        scroll(app.collectionViews.firstMatch, to: text, clearOf: button("New page"))
    }

    /// Brings an element clear of a bar drawn over the foot of its list: one half under the bar counts
    /// as hittable, and a touch at its middle lands on the bar.
    private func scroll(_ list: XCUIElement, to element: XCUIElement, clearOf bar: XCUIElement) {
        let bottom = bar.exists ? bar.frame.minY : app.frame.maxY
        for _ in 0..<8 where !(element.exists && element.isHittable && element.frame.maxY <= bottom) {
            let isAbove = element.exists && element.frame.midY < list.frame.midY
            if isAbove { list.swipeDown(velocity: .slow) } else { list.swipeUp(velocity: .slow) }
            settle(0.4)
        }
    }

    /// The day opens on the current hour, and the demo's blocks sit around it.
    private func longPressBlock(_ title: String) -> Bool {
        // Inside the grid's scroll view: the list pane's tray draws the same block, hidden underneath.
        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", title)).firstMatch
        guard block.exists(within: 8) else {
            missed.append("\(name): block \(title)")
            return false
        }
        // The hold doesn't scroll, so a block above or below the hours on screen is brought into view.
        let grid = app.scrollViews.firstMatch
        for _ in 0..<6 where !block.isHittable {
            if block.frame.midY < grid.frame.midY { grid.swipeDown(velocity: .slow) } else { grid.swipeUp(velocity: .slow) }
        }
        holdForMenu(block)
        settle(0.8)
        return true
    }

    /// A fresh Today with two rows selected. Each selection verb starts from here, since closing a
    /// menu by tapping elsewhere is not reliable and can choose one of its items.
    private func selectTwo() -> Bool {
        relaunch()
        guard tap(button("Select"), "select") else {
            return false
        }
        tapRow("Call mom")
        tapRow("Transfer $1,200 to HYSA")
        return true
    }

    /// Scrolls a form until the element is on screen, since a lazy list has no row for it until then.
    private func scrolledTo(_ element: XCUIElement) -> XCUIElement {
        let list = app.collectionViews.firstMatch
        for _ in 0..<6 where !(element.exists && element.isHittable) {
            list.swipeUp()
            settle(0.4)
        }
        return element
    }
}
