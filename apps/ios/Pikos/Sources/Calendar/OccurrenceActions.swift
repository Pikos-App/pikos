import PikosCore
import PikosSupport
import SwiftUI

/// Finishing or skipping a page from any checkbox or hold menu. One date of a series is closed as
/// that date, and asks first when earlier days are still open.
@MainActor
enum OccurrenceActions {
    enum Scope {
        case one
        case all
    }

    enum Gesture {
        case complete
        case skip
    }

    /// Held rather than acted on, because ticking last Monday's standup with three earlier Mondays
    /// open is ambiguous.
    struct ScopeQuestion {
        let gesture: Gesture
        let page: PageFacts
        /// Open days before today, oldest first, not counting this one.
        let backlog: [String]

        var title: String {
            let name = "“\(page.title.isEmpty ? "Untitled" : page.title)”"
            let day = DayLabel.short(page.occurrenceDate ?? "")

            switch gesture {
            case .complete: return "Mark \(name) done for \(day)?"
            case .skip: return "Skip \(name) on \(day)?"
            }
        }

        var oneLabel: String {
            switch gesture {
            case .complete: return String(localized: "Just this one")
            case .skip: return String(localized: "This date")
            }
        }

        var allLabel: String {
            switch gesture {
            case .complete: return String(localized: "This and everything before today")
            case .skip: return String(localized: "All \(backlog.count + 1) open days")
            }
        }

        /// Every day the second choice acts on, so its count can be checked. Three named at most,
        /// as on the Mac: eleven dates in a sheet's message go unread.
        var message: String {
            let all = ([page.occurrenceDate].compactMap { $0 } + backlog).sorted()
            let list =
                all.count <= 3
                ? all.map { DayLabel.short($0) }.joined(separator: ", ")
                : all.prefix(2).map { DayLabel.short($0) }.joined(separator: ", ")
                    + ", and \(all.count - 2) more"
            return "\(all.count) days before today are still open: \(list)."
        }
    }

    static func toggleDone(
        _ page: PageFacts, asking state: Binding<PageActionState>, in store: WorkspaceStore
    ) async {
        let isOpen = !page.pageStatus.isClosed
        let finishesOneDate = page.actsOnOneDate && isOpen
        guard finishesOneDate else {
            await store.setStatus(pageId: page.id, done: isOpen)
            return
        }

        let backlog = await store.backlog(behind: page)
        if backlog.isEmpty {
            await store.completeOccurrences(page, andBacklog: [])
        } else {
            state.wrappedValue.closing = ScopeQuestion(gesture: .complete, page: page, backlog: backlog)
        }
    }

    /// Asks only for a date before today, as the Mac does: a skip of today or later is of that date.
    static func skip(
        _ page: PageFacts, asking state: Binding<PageActionState>, in store: WorkspaceStore
    ) async {
        guard page.actsOnOneDate else {
            await store.skip(page)
            return
        }

        let isOverdue = page.occurrenceDate.map { $0 < DayLabel.today() } ?? false
        let backlog = isOverdue ? await store.backlog(behind: page) : []
        if backlog.isEmpty {
            await store.skipDates(of: page, andBacklog: [])
        } else {
            state.wrappedValue.closing = ScopeQuestion(gesture: .skip, page: page, backlog: backlog)
        }
    }

    static func resolve(_ question: ScopeQuestion, scope: Scope, in store: WorkspaceStore) async {
        let backlog = scope == .all ? question.backlog : []

        switch question.gesture {
        case .complete: await store.completeOccurrences(question.page, andBacklog: backlog)
        case .skip: await store.skipDates(of: question.page, andBacklog: backlog)
        }
    }
}

extension CalendarEntry {
    /// An imported occurrence is resolved on its own day, and a native series from its head, which
    /// is a real block. A later native date up to today is offered too: the head behind it is
    /// still open, so the tick asks Just this one or everything before today, the Mac's question.
    /// A native date after today stays the head's to reach, so a series isn't finished weeks early.
    @MainActor
    var canCompleteOccurrence: Bool {
        let isDueByToday = (originalDate ?? "") <= DayLabel.today()

        return isSyncedOrigin || !isVirtual || isDueByToday
    }
}
