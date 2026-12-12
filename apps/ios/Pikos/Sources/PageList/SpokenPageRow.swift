import PikosSupport
import SwiftUI

/// A page's row as one VoiceOver stop that names the page first, with the row's verbs as its actions.
///
/// Only while VoiceOver is on: Voice Control and Switch Control reach the checkbox and the date as
/// controls of their own, which one element would take away.
struct SpokenPageRow: ViewModifier {
    let page: PageFacts
    /// The row's second line, read only when asked for.
    let detail: String?
    var showsFolder = false
    /// Nil outside select mode. In it a row has no verbs, only its selected state.
    var isSelected: Bool?
    @Binding var actions: PageActionState
    let onActivate: () -> Void

    @Environment(WorkspaceStore.self) private var store
    @Environment(ExportStore.self) private var exports
    @Environment(Route.self) private var route
    @Environment(\.readsRowsWhole) private var readsRowsWhole

    func body(content: Content) -> some View {
        if readsRowsWhole {
            content
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label)
                .accessibilityAddTraits(isSelected == true ? [.isButton, .isSelected] : .isButton)
                .accessibilityCustomContent(Self.detailKey, detail.map { Text($0) })
                .accessibilityAction(.default, onActivate)
                .accessibilityActions {
                    // SwiftUI hands the element its actions last first.
                    ForEach((isSelected == nil ? verbs : []).reversed()) { verb in
                        Button(verb.name, action: verb.run)
                    }
                }
        } else {
            content
        }
    }

    private static let detailKey = AccessibilityCustomContentKey("Details")

    private var label: String {
        var parts = [page.title.isEmpty ? String(localized: "Untitled") : page.title]

        if let start = page.scheduledStart {
            let tone = RowDateTone.row(
                start: start, isDone: page.isDone, isNextDue: false, today: DayLabel.today(now: route.today))
            parts.append(ScheduleLabel(iso: start, end: page.scheduledEnd, tone: tone, today: route.today).spokenLabel)
        }

        if page.isDone { parts.append(String(localized: "Completed")) }

        if let priority = PagePriority(stored: page.priority) {
            parts.append(String(localized: "\(priority.name) priority"))
        }

        if page.isRecurring { parts.append(String(localized: "Repeats")) }

        if showsFolder, let folder = store.folders.first(where: { $0.id == page.folderId }) {
            parts.append(folder.name)
        }

        return parts.joined(separator: ", ")
    }

    // MARK: - Verbs

    private struct Verb: Identifiable {
        let name: String
        let run: () -> Void

        var id: String { name }
    }

    /// The swipe's and hold menu's verbs, flat: a `Menu` or `Picker` among accessibility actions is
    /// dropped, and can take the rest with it.
    private var verbs: [Verb] {
        let toggle = Verb(name: page.isDone ? String(localized: "Mark as not done") : String(localized: "Mark as done")) {
            Task { await store.setStatus(pageId: page.id, done: !page.isDone) }
        }

        return [toggle] + dateVerbs + filingVerbs + priorityVerbs + pageVerbs
    }

    private var dateVerbs: [Verb] {
        guard !page.scheduleLocked else { return [] }

        var verbs = WhenChoice.allCases.map { choice in
            Verb(name: choice.label) { Task { await store.send(page, to: choice) } }
        }
        verbs.append(Verb(name: String(localized: "Pick a date…")) { actions.sheet = .schedule(page) })

        if page.scheduledStart != nil {
            verbs.append(Verb(name: String(localized: "Pick a time…")) { actions.sheet = .time(page) })
        }

        if page.offers(.clearDate) {
            verbs.append(Verb(name: String(localized: "No date")) { Task { await store.clearDate(page) } })
        }

        return verbs
    }

    private var filingVerbs: [Verb] {
        var verbs: [Verb] = []

        if page.offers(.moveToFolder) {
            verbs.append(Verb(name: String(localized: "Move to folder")) { actions.sheet = .folder(page) })
        }

        verbs.append(Verb(name: String(localized: "Tags…")) { actions.sheet = .tags(page) })

        if !page.scheduleLocked {
            verbs.append(Verb(name: String(localized: "Repeat…")) { actions.sheet = .repeatRule(page) })

            if page.isRecurring {
                verbs.append(
                    Verb(name: String(localized: "Stop repeating")) {
                        Task { await store.stopRepeating(pageId: page.id, title: page.title) }
                    })
            }
        }

        return verbs
    }

    private var priorityVerbs: [Verb] {
        let current = PagePriority(stored: page.priority)
        var verbs = PagePriority.allCases.filter { $0 != current }.map { priority in
            Verb(name: String(localized: "\(priority.name) priority")) {
                Task { await store.setPriority(pageId: page.id, priority: priority.value) }
            }
        }

        if current != nil {
            verbs.append(
                Verb(name: String(localized: "No priority")) {
                    Task { await store.setPriority(pageId: page.id, priority: nil) }
                })
        }

        return verbs
    }

    private var pageVerbs: [Verb] {
        var verbs: [Verb] = []

        if page.offers(.rename) {
            verbs.append(
                Verb(name: String(localized: "Rename")) {
                    actions.renameText = page.title
                    actions.renaming = page
                })
        }

        verbs.append(
            Verb(name: String(localized: "Share…")) {
                Task { await exports.share(page, from: $actions, reportingTo: store) }
            })
        verbs.append(Verb(name: String(localized: "Delete")) { actions.delete(page, in: store) })

        return verbs
    }
}

private extension EnvironmentValues {
    /// A debug build takes `PIKOS_ROWS_READ_WHOLE`, since no test can turn VoiceOver on.
    var readsRowsWhole: Bool {
        #if DEBUG
            if ProcessInfo.processInfo.environment["PIKOS_ROWS_READ_WHOLE"] == "1" { return true }
        #endif

        return accessibilityVoiceOverEnabled
    }
}
