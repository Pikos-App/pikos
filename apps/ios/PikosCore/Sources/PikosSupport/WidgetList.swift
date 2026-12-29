import Foundation
import PikosCore

/// A list the List widget can show, read the way the app's views read it.
///
/// Here rather than in the widget extension so a host test can open a real workspace and read
/// exactly what the widget would: no test target builds the extension.
public enum WidgetList: Equatable, Sendable {
    case today
    case upcoming
    case inbox
    case folder(id: String)

    /// Where a tap on the widget's background opens the app.
    public var link: URL? {
        switch self {
        case .today: return URL(string: "pikos://today")
        case .upcoming: return URL(string: "pikos://upcoming")
        case .inbox: return URL(string: "pikos://inbox")
        case .folder(let id): return URL(string: "pikos://folder/\(id)")
        }
    }

    /// The open pages the widget draws, in its order. Upcoming is the next seven days in time
    /// order; its bounds are inclusive strings, so the upper one is the day after the last day wanted.
    /// The Inbox and a folder come in the order picked for them in the app.
    public func openPages(
        in workspace: ReadOnlyWorkspace, preferences: Preferences = .shared
    ) async throws -> [PageSummary] {
        switch self {
        case .today:
            return try await workspace.listToday().sorted(by: Self.inTimeOrder)
        case .upcoming:
            let query = PageQuery(
                scheduledAfter: Self.day(offset: 1), scheduledBefore: Self.day(offset: 8), hasSchedule: true,
                openOnly: true)
            return try await workspace.listPages(query: query).sorted(by: Self.inTimeOrder)
        case .inbox:
            let sort = preferences.listSort(for: Preferences.inboxViewID)
            return try await Self.wholeList(.inbox, sort: sort, in: workspace)
        case .folder(let id):
            let isCalendarFolder = try await workspace.listFolders().contains { $0.id == id && $0.isExternalCalendar }
            let sort = preferences.listSort(for: id, fallback: .unsorted(isCalendarFolder: isCalendarFolder))
            return try await Self.wholeList(.folder(id: id), sort: sort, in: workspace)
        }
    }

    /// A ring's tick, written from the widget's own process; `CompletePageIntent` says why that is safe.
    public static func setDone(_ done: Bool, pageId: String, workspaceAt path: String) async throws {
        let workspace = try await Workspace.openCurrent(path: path)
        try await workspace.setPageStatus(pageId: pageId, done: done)
    }

    /// What a widget shows in place of its pages when it couldn't read them. A read is refused only
    /// for a workspace this build would migrate, which the app does the next time it opens. A phone where
    /// Pikos has never been opened has no workspace file yet.
    public static func failureNote(_ error: Error) -> String {
        if case WorkspaceError.Refused = error {
            return String(localized: "Open Pikos to finish updating")
        }

        if case WorkspaceError.Open(_, "no workspace file", _) = error {
            return String(localized: "Open Pikos to get started")
        }

        return String(localized: "Can’t read your pages")
    }

    private static func wholeList(
        _ scope: ListScope, sort: PageSort.Mode, in workspace: ReadOnlyWorkspace
    ) async throws -> [PageSummary] {
        try await workspace.listWindow(scope: scope, sort: sort.listSort, after: nil, limit: .max).pages
    }

    /// Both reads come back in stored order, not the app's time order, so the widget sorts them.
    private static func inTimeOrder(_ a: PageSummary, _ b: PageSummary) -> Bool {
        PageSort.instant(of: a.scheduledStart ?? "") < PageSort.instant(of: b.scheduledStart ?? "")
    }

    private static func day(offset days: Int) -> String {
        let now = Date()
        let target = Calendar.current.date(byAdding: .day, value: days, to: now) ?? now
        return DayLabel.today(now: target)
    }
}
