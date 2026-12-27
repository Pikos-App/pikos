import PikosCore
import XCTest

@testable import PikosSupport

final class WidgetListTests: XCTestCase {
    private var path: String!

    override func setUpWithError() throws {
        path = FileManager.default.temporaryDirectory
            .appendingPathComponent("pikos-\(UUID().uuidString).db")
            .path
    }

    override func tearDownWithError() throws {
        for suffix in ["", "-wal", "-shm"] {
            try? FileManager.default.removeItem(atPath: path + suffix)
        }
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
}
