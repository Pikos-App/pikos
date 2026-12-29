import PikosCore
import SQLite3
import XCTest

@testable import PikosSupport

final class WidgetListTests: XCTestCase {
    private var path: String!
    private var suiteName: String!
    private var preferences: Preferences!

    override func setUpWithError() throws {
        path = FileManager.default.temporaryDirectory
            .appendingPathComponent("pikos-\(UUID().uuidString).db")
            .path
        suiteName = "pikos-widget-list-\(UUID().uuidString)"
        preferences = Preferences(store: try XCTUnwrap(UserDefaults(suiteName: suiteName)))
    }

    override func tearDownWithError() throws {
        for suffix in ["", "-wal", "-shm"] {
            try? FileManager.default.removeItem(atPath: path + suffix)
        }
        UserDefaults.standard.removePersistentDomain(forName: suiteName)
    }

    func testEveryListsLinkOpensThatList() async throws {
        let workspace = try await Workspace.open(path: path)
        let folder = try await workspace.createFolder(name: "Errands", color: nil)

        let opened = [WidgetList.today, .upcoming, .inbox, .folder(id: folder.id)].map { list in
            list.link.flatMap { parseDeepLink(url: $0.absoluteString) }
        }

        XCTAssertEqual(
            opened,
            [.view(viewId: .today), .view(viewId: .upcoming), .view(viewId: .inbox), .folder(folderId: folder.id)])
    }

    // qa: IOS-50
    func testAPageAddedForTodayIsInTheNextReadOfTheListWidgetsToday() async throws {
        let workspace = try await Workspace.open(path: path)
        _ = try await workspace.createPage(page: NewPage(title: "Dentist", scheduledStart: DayLabel.today()))

        let widget = try await ReadOnlyWorkspace.openExisting(path: path)
        let titles = try await WidgetList.today.openPages(in: widget).map(\.title)

        XCTAssertEqual(titles, ["Dentist"])
    }

    // qa: IOS-41:2
    func testTickingARingTakesItsPageOutOfTheNextReadAndLeavesTheOthers() async throws {
        let workspace = try await Workspace.open(path: path)
        let dentist = try await workspace.createPage(page: NewPage(title: "Dentist", scheduledStart: DayLabel.today()))
        _ = try await workspace.createPage(page: NewPage(title: "Call mom", scheduledStart: DayLabel.today()))

        try await WidgetList.setDone(true, pageId: dentist.id, workspaceAt: path)

        let widget = try await ReadOnlyWorkspace.openExisting(path: path)
        let titles = try await WidgetList.today.openPages(in: widget).map(\.title)
        XCTAssertEqual(titles, ["Call mom"])
    }

    func testTickingARepeatingPagesRingMovesItToItsNextDay() async throws {
        let workspace = try await Workspace.open(path: path)
        let today = DayLabel.today()
        let stretch = try await workspace.createPage(page: NewPage(title: "Stretch", scheduledStart: today))
        try await workspace.setRecurrence(
            pageId: stretch.id, rrule: "FREQ=DAILY", scheduledStart: today, scheduledEnd: nil,
            timezone: TimeZone.current.identifier)

        try await WidgetList.setDone(true, pageId: stretch.id, workspaceAt: path)

        let page = try await workspace.getPage(id: stretch.id)
        let tomorrow = DayLabel.today(now: Calendar.current.date(byAdding: .day, value: 1, to: Date())!)
        XCTAssertEqual(page.status, "not_started")
        XCTAssertEqual(page.scheduledStart, tomorrow)
    }

    func testAWidgetAddedBeforePikosHasEverOpenedSaysToOpenIt() async {
        do {
            _ = try await ReadOnlyWorkspace.openExisting(path: path)
            XCTFail("there is no workspace to open")
        } catch {
            XCTAssertEqual(WidgetList.failureNote(error), "Open Pikos to get started")
        }
    }

    func testAWidgetAfterAnUpdateSaysToOpenPikosAndAnyOtherFailureSaysItCantRead() async {
        XCTAssertEqual(
            WidgetList.failureNote(WorkspaceError.Refused(message: "Pikos has updated.")),
            "Open Pikos to finish updating")
        XCTAssertEqual(WidgetList.failureNote(WorkspaceError.TooNew), "Can’t read your pages")
    }

    // qa: LIST-21:4
    func testTodayIsInTimeOrderWithTheAllDayPageAfterTheTimedOnes() async throws {
        let workspace = try await Workspace.open(path: path)
        let today = DayLabel.today()
        _ = try await workspace.createPage(page: NewPage(title: "Bins out", scheduledStart: today))
        _ = try await workspace.createPage(page: NewPage(title: "Dinner", scheduledStart: today + "T19:00:00"))
        _ = try await workspace.createPage(page: NewPage(title: "Dentist", scheduledStart: today + "T09:00:00"))

        let widget = try await ReadOnlyWorkspace.openExisting(path: path)
        let titles = try await WidgetList.today.openPages(in: widget).map(\.title)

        XCTAssertEqual(titles, ["Dentist", "Dinner", "Bins out"])
    }

    // qa: LIST-21:4
    func testUpcomingPutsADaysAllDayPageAfterItsTimedPages() async throws {
        let workspace = try await Workspace.open(path: path)
        let tomorrow = DayLabel.today(now: Calendar.current.date(byAdding: .day, value: 1, to: Date())!)
        _ = try await workspace.createPage(page: NewPage(title: "Bins out", scheduledStart: tomorrow))
        _ = try await workspace.createPage(page: NewPage(title: "Dentist", scheduledStart: tomorrow + "T09:00:00"))

        let widget = try await ReadOnlyWorkspace.openExisting(path: path)
        let titles = try await WidgetList.upcoming.openPages(in: widget).map(\.title)

        XCTAssertEqual(titles, ["Dentist", "Bins out"])
    }

    func testAFolderIsInTheOrderPickedForItInTheApp() async throws {
        let workspace = try await Workspace.open(path: path)
        let folder = try await workspace.createFolder(name: "Errands", color: nil)
        try await addPages(to: workspace, folderId: folder.id)

        var orders: [PageSort.Mode: [String]] = [:]
        for mode in PageSort.Mode.allCases {
            preferences.setListSort(mode, for: folder.id)
            orders[mode] = try await titles(.folder(id: folder.id))
        }

        XCTAssertEqual(orders, Self.expectedOrders)
    }

    func testTheInboxIsInTheOrderPickedForItInTheApp() async throws {
        let workspace = try await Workspace.open(path: path)
        try await addPages(to: workspace, folderId: nil)

        var orders: [PageSort.Mode: [String]] = [:]
        for mode in PageSort.Mode.allCases {
            preferences.setListSort(mode, for: Preferences.inboxViewID)
            orders[mode] = try await titles(.inbox)
        }

        XCTAssertEqual(orders, Self.expectedOrders)
    }

    func testAFolderNobodySortedIsManualAndACalendarsFolderIsByDate() async throws {
        let workspace = try await Workspace.open(path: path)
        let folder = try await workspace.createFolder(name: "Errands", color: nil)
        try await addPages(to: workspace, folderId: folder.id)

        let own = try await titles(.folder(id: folder.id))
        try makeCalendarFolder(folder.id)
        let calendars = try await titles(.folder(id: folder.id))

        XCTAssertEqual(own, Self.expectedOrders[.manual])
        XCTAssertEqual(calendars, Self.expectedOrders[.date])
    }

    private static let expectedOrders: [PageSort.Mode: [String]] = [
        .manual: ["Dentist", "Bins", "Call mom", "Apples"],
        .date: ["Call mom", "Dentist", "Bins", "Apples"],
        .title: ["Apples", "Bins", "Call mom", "Dentist"],
        .priority: ["Bins", "Apples", "Call mom", "Dentist"],
    ]

    private func addPages(to workspace: Workspace, folderId: String?) async throws {
        let pages = [
            NewPage(title: "Bins", folderId: folderId, scheduledStart: "2026-03-04"),
            NewPage(title: "Call mom", folderId: folderId, scheduledStart: "2026-03-02T09:00:00"),
            NewPage(title: "Apples", folderId: folderId),
            NewPage(title: "Dentist", folderId: folderId, scheduledStart: "2026-03-03T09:00:00"),
        ]
        var ids: [String] = []
        for page in pages {
            ids.append(try await workspace.createPage(page: page).id)
        }

        _ = try await workspace.updatePage(id: ids[0], edit: PageEdit(priority: 1))
        _ = try await workspace.updatePage(id: ids[2], edit: PageEdit(priority: 2))
        try await workspace.movePages(ids: [ids[3]], after: nil, before: ids[0])
    }

    private func titles(_ list: WidgetList) async throws -> [String] {
        let widget = try await ReadOnlyWorkspace.openExisting(path: path)

        return try await list.openPages(in: widget, preferences: preferences).map(\.title)
    }

    /// Only a calendar sync makes one of these, so the test marks the row itself. The change log's
    /// triggers call functions that only Pikos's own connections have.
    private func makeCalendarFolder(_ id: String) throws {
        var database: OpaquePointer?
        defer { sqlite3_close(database) }
        XCTAssertEqual(sqlite3_open(path, &database), SQLITE_OK)
        for function in ["pikos_now_ms", "pikos_hlc_next", "pikos_writer"] {
            sqlite3_create_function(
                database, function, -1, SQLITE_UTF8, nil, { context, _, _ in sqlite3_result_int64(context, 0) }, nil,
                nil)
        }

        let marked = sqlite3_exec(
            database, "UPDATE folders SET is_external_calendar = 1 WHERE id = '\(id)'", nil, nil, nil)
        XCTAssertEqual(marked, SQLITE_OK, String(cString: sqlite3_errmsg(database)))
    }
}
