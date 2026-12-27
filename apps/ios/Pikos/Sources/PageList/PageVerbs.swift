import PikosSupport
import SwiftUI

/// `PageActionsMenu`'s verbs in its order and words, flat, for VoiceOver's actions: a `Menu` or
/// `Picker` among accessibility actions is dropped, and can take the rest with it.
@MainActor
struct PageVerbs {
    let page: PageFacts
    @Binding var state: PageActionState
    let store: WorkspaceStore
    let exports: ExportStore

    struct Verb: Identifiable {
        let name: String
        let run: () -> Void

        var id: String { name }
    }

    var all: [Verb] {
        completion + skipVerbs + dateVerbs + repeatVerbs + priorityVerbs + filingVerbs + pageVerbs
    }

    private var completion: [Verb] {
        guard !page.waitsForEarlierDay else { return [] }

        return [
            Verb(name: page.pageStatus.isClosed ? String(localized: "Reopen") : String(localized: "Complete")) {
                Task { await OccurrenceActions.toggleDone(page, asking: $state, in: store) }
            }
        ]
    }

    private var skipVerbs: [Verb] {
        guard page.canSkip else { return [] }

        return [
            Verb(name: String(localized: "Skip")) {
                Task { await OccurrenceActions.skip(page, asking: $state, in: store) }
            }
        ]
    }

    private var dateVerbs: [Verb] {
        guard page.canSendToDay else { return [] }

        var verbs = WhenChoice.allCases.map { choice in
            Verb(name: choice.label) { Task { await store.send(page, to: choice) } }
        }
        verbs.append(Verb(name: String(localized: "Pick a date…")) { state.sheet = .schedule(page) })

        if page.scheduledStart != nil {
            verbs.append(Verb(name: String(localized: "Pick a time…")) { state.sheet = .time(page) })
        }

        if page.offers(.clearDate) {
            let name =
                page.isRecurring
                ? String(localized: "No date, also stops the repeat") : String(localized: "No date")
            verbs.append(Verb(name: name) { Task { await store.clearDate(page) } })
        }

        return verbs
    }

    private var repeatVerbs: [Verb] {
        guard !page.scheduleLocked else { return [] }

        return [Verb(name: String(localized: "Repeat…")) { state.sheet = .repeatRule(page) }]
    }

    private var priorityVerbs: [Verb] {
        let current = PagePriority(stored: page.priority)
        var verbs = PagePriority.allCases.filter { $0 != current }.map { priority in
            Verb(name: String(localized: "\(priority.name) priority")) {
                Task { await store.changePriority(of: [page], to: priority) }
            }
        }

        if current != nil {
            verbs.append(
                Verb(name: String(localized: "No priority")) {
                    Task { await store.changePriority(of: [page], to: nil) }
                })
        }

        return verbs
    }

    private var filingVerbs: [Verb] {
        var verbs: [Verb] = []

        if page.offers(.moveToFolder) {
            verbs.append(Verb(name: String(localized: "Move to folder")) { state.sheet = .folder(page) })
        }

        verbs.append(Verb(name: String(localized: "Tags…")) { state.sheet = .tags(page) })

        return verbs
    }

    private var pageVerbs: [Verb] {
        var verbs: [Verb] = []

        if page.offers(.rename) {
            verbs.append(
                Verb(name: String(localized: "Rename")) {
                    state.renameText = page.title
                    state.renaming = page
                })
        }

        verbs.append(
            Verb(name: String(localized: "Share…")) {
                Task { await exports.share(page, from: $state, reportingTo: store) }
            })

        if page.isCalendarsDate {
            verbs.append(
                Verb(name: String(localized: "Remove this date from Pikos")) {
                    Task { await store.deleteDate(of: page) }
                })
        } else {
            verbs.append(Verb(name: String(localized: "Delete")) { state.delete(page, in: store) })
        }

        return verbs
    }
}
