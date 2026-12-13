import PikosCore
import PikosSupport
import SwiftUI

/// Finishing a page from a block's checkbox or any hold menu. One date of a series is finished as
/// that date, and asks first when earlier days are still open.
@MainActor
enum OccurrenceActions {
    enum Scope {
        case one
        case all
    }

    /// Held rather than acted on, because ticking last Monday's standup with three earlier Mondays
    /// open is ambiguous.
    struct ScopeQuestion {
        let page: PageFacts
        /// Open days before today, oldest first, not counting this one.
        let backlog: [String]

        var title: String {
            let name = "“\(page.title.isEmpty ? "Untitled" : page.title)”"
            return "Mark \(name) done for \(DayLabel.short(page.occurrenceDate ?? ""))?"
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
        let finishesOneDate = page.actsOnOneDate && !page.isDone
        guard finishesOneDate else {
            await store.setStatus(pageId: page.id, done: !page.isDone)
            return
        }

        let backlog = await store.backlog(behind: page)
        if backlog.isEmpty {
            await store.completeOccurrences(page, andBacklog: [])
        } else {
            state.wrappedValue.completing = ScopeQuestion(page: page, backlog: backlog)
        }
    }

    static func resolve(_ question: ScopeQuestion, scope: Scope, in store: WorkspaceStore) async {
        await store.completeOccurrences(question.page, andBacklog: scope == .all ? question.backlog : [])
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
