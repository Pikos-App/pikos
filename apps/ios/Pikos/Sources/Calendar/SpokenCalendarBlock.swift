import PikosCore
import PikosSupport
import SwiftUI

/// A page drawn on a calendar, timed, all-day or in Up next, as one element that says what it is and
/// carries the verbs its hold menu has.
struct SpokenCalendarBlock: ViewModifier {
    let entry: CalendarEntry
    /// The weekday or weekdays it's on, where more than one day is on screen.
    var day: String?
    var continuesBefore = false
    var continuesAfter = false
    @Binding var actions: PageActionState
    let occurrences: OccurrenceActions

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route

    func body(content: Content) -> some View {
        content
            .accessibilityElement(children: .combine)
            .accessibilityLabel(label)
            .accessibilityInputLabels([BlockSpeech.title(of: entry)])
            .accessibilityAddTraits(.isButton)
            .accessibilityActions {
                // Last first, as in `SpokenPageRow`.
                ForEach(verbs.reversed()) { verb in
                    Button(verb.name, action: verb.run)
                }
            }
    }

    private var label: String {
        BlockSpeech.label(
            for: entry, day: day,
            time: CalendarPalette.timeLabel(start: entry.scheduledStart, end: entry.scheduledEnd),
            continuesBefore: continuesBefore, continuesAfter: continuesAfter)
    }

    // MARK: - Verbs

    private struct Verb: Identifiable {
        let name: LocalizedStringKey
        let run: () -> Void
        let id: Int
    }

    private var verbs: [Verb] {
        let open = (LocalizedStringKey("Open"), { route.open(page: entry.pageId) })
        let all = [open] + (entry.isRecurring ? occurrenceVerbs : [toggle])

        return all.enumerated().map { index, verb in Verb(name: verb.0, run: verb.1, id: index) }
    }

    private var toggle: (LocalizedStringKey, () -> Void) {
        let isDone = entry.status == "done"

        return (
            isDone ? "Reopen" : "Complete",
            { Task { await store.setStatus(pageId: entry.pageId, done: !isDone) } }
        )
    }

    private var occurrenceVerbs: [(LocalizedStringKey, () -> Void)] {
        var verbs: [(LocalizedStringKey, () -> Void)] = []

        if entry.status != "done" {
            if entry.canCompleteOccurrence {
                verbs.append(("Complete this one", { Task { await occurrences.act(.complete, on: entry, in: store) } }))
            }

            if entry.canMoveOccurrence {
                verbs.append(("Move", { occurrences.moving = OccurrenceActions.Moving(entry: entry) }))
            }

            verbs.append((entry.deleteDateLabel, { Task { await occurrences.act(.skip, on: entry, in: store) } }))
        }

        if !entry.scheduleLocked {
            verbs.append(("Delete", { actions.delete(PageFacts(entry), in: store) }))
        }

        return verbs
    }
}
