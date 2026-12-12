import PikosCore
import PikosSupport
import SwiftUI

/// What a block's menu has asked to be done to one date of a series, and the question that can come
/// first. Held by the screen, as `PageActionState` is.
@MainActor
@Observable
final class OccurrenceActions {
    enum Verb {
        case complete
        case skip
    }

    enum Scope {
        case one
        case all
    }

    /// The occurrence whose move sheet is open. A wrapper because `sheet(item:)` needs
    /// `Identifiable` and the generated records are not; `key` is distinct per drawn occurrence,
    /// which `page_id` is not.
    struct Moving: Identifiable {
        let entry: CalendarEntry
        var id: String { entry.key }
    }

    /// A gesture that landed on a series which has fallen behind. Held rather than acted on,
    /// because ticking last Monday's standup with three earlier Mondays open is ambiguous.
    struct ScopeQuestion: Identifiable {
        let id = UUID()
        let entry: CalendarEntry
        let verb: Verb
        /// Open days before today, oldest first, not counting this one.
        let backlog: [String]

        var title: String {
            let name = "“\(entry.title.isEmpty ? "Untitled" : entry.title)”"
            let day = DayLabel.short(gesturedDay)
            return verb == .complete ? "Mark \(name) done for \(day)?" : "Delete \(name) on \(day)?"
        }

        /// Every day the second choice acts on, so its count can be checked. Three named at most,
        /// as on the Mac: eleven dates in a sheet's message go unread.
        var message: String {
            let all = ([gesturedDay] + backlog).sorted()
            let list =
                all.count <= 3
                ? all.map { DayLabel.short($0) }.joined(separator: ", ")
                : all.prefix(2).map { DayLabel.short($0) }.joined(separator: ", ")
                    + ", and \(all.count - 2) more"
            return "\(all.count) days before today are still open: \(list)."
        }

        private var gesturedDay: String {
            entry.originalDate ?? String(entry.scheduledStart.prefix(10))
        }
    }

    var moving: Moving?
    var question: ScopeQuestion?

    var isAsking: Bool {
        get { question != nil }
        set { if !newValue { question = nil } }
    }

    /// Ask first, but only when there is a backlog behind the occurrence. The prompt
    /// disambiguates rather than confirms, so a tick that is not behind commits straight away.
    func act(_ verb: Verb, on entry: CalendarEntry, in store: WorkspaceStore) async {
        let backlog = await store.backlog(behind: entry)
        if backlog.isEmpty {
            return await commit(verb, on: entry, backlog: [], in: store)
        }
        question = ScopeQuestion(entry: entry, verb: verb, backlog: backlog)
    }

    func resolve(_ question: ScopeQuestion, scope: Scope, in store: WorkspaceStore) async {
        self.question = nil
        await commit(
            question.verb, on: question.entry, backlog: scope == .all ? question.backlog : [], in: store)
    }

    private func commit(_ verb: Verb, on entry: CalendarEntry, backlog: [String], in store: WorkspaceStore) async {
        let title = entry.title.isEmpty ? "Untitled" : entry.title
        switch verb {
        case .complete:
            _ = await store.completeOccurrences(entry, andBacklog: backlog)
        case .skip:
            _ = await store.skipOccurrences(entry, andBacklog: backlog, title: title)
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

    /// Any date of a series can be re-timed on its own, the head's included, but never on an
    /// active mirror.
    var canMoveOccurrence: Bool { !scheduleLocked }

    /// The Mac's words for the same write: a synced calendar keeps the date, so only Pikos drops it.
    var deleteDateLabel: LocalizedStringKey {
        scheduleLocked ? "Remove this date from Pikos" : "Delete this date"
    }
}

/// A block's hold menu, on the calendar and in Up next. A one-off block is its page, so it gets the
/// list's whole menu. A repeating block is one occurrence of many, so its verbs are about this one,
/// and its Delete asks this date or all of them, as the list's does.
struct OccurrenceMenu: View {
    let entry: CalendarEntry
    @Binding var pageActions: PageActionState
    let occurrences: OccurrenceActions

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route

    var body: some View {
        Button {
            route.open(page: entry.pageId)
        } label: {
            Label("Open", systemImage: "doc.text")
        }

        if entry.isRecurring {
            if entry.status != "done" {
                if entry.canCompleteOccurrence {
                    Button {
                        Task { await occurrences.act(.complete, on: entry, in: store) }
                    } label: {
                        Label("Complete this one", systemImage: TaskSymbol.done)
                    }
                } else {
                    // Shown and disabled rather than missing: a native series is finished from its
                    // earliest open day, and a verb that silently vanishes reads as a bug.
                    Button {} label: {
                        Label("Complete this one", systemImage: TaskSymbol.done)
                        Text("Finish its earlier open day first")
                    }
                    .disabled(true)
                }
                if entry.canMoveOccurrence {
                    Button {
                        occurrences.moving = OccurrenceActions.Moving(entry: entry)
                    } label: {
                        Label("Move…", systemImage: "calendar.badge.clock")
                    }
                }
                Button {
                    Task { await occurrences.act(.skip, on: entry, in: store) }
                } label: {
                    Label(entry.deleteDateLabel, systemImage: "calendar.badge.minus")
                }
            }
            if !entry.scheduleLocked {
                Divider()
                Button(role: .destructive) {
                    pageActions.delete(PageFacts(entry), in: store)
                } label: {
                    Label("Delete", systemImage: "trash")
                }
            }
        } else {
            PageActionsMenu(page: PageFacts(entry), state: $pageActions)
        }
    }
}

extension View {
    /// Attach the move sheet and the question an `OccurrenceMenu` can ask for, once per screen.
    func occurrenceActionSheets(_ occurrences: OccurrenceActions) -> some View {
        modifier(OccurrenceActionSheets(occurrences: occurrences))
    }
}

private struct OccurrenceActionSheets: ViewModifier {
    @Bindable var occurrences: OccurrenceActions

    @Environment(WorkspaceStore.self) private var store

    func body(content: Content) -> some View {
        content
            .sheet(item: $occurrences.moving) { MoveOccurrenceSheet(entry: $0.entry) }
            .confirmationDialog(
                occurrences.question?.title ?? "", isPresented: $occurrences.isAsking,
                titleVisibility: .visible, presenting: occurrences.question
            ) { question in
                Button("Just this one") {
                    Task { await occurrences.resolve(question, scope: .one, in: store) }
                }
                Button("This and everything before today") {
                    Task { await occurrences.resolve(question, scope: .all, in: store) }
                }
                Button("Cancel", role: .cancel) { occurrences.question = nil }
            } message: { question in
                Text(question.message)
            }
    }
}
