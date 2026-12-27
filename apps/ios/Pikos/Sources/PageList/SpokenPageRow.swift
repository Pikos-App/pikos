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
                start: start, isClosed: page.pageStatus.isClosed, isNextDue: false, today: DayLabel.today(now: route.today))
            parts.append(ScheduleLabel(iso: start, end: page.scheduledEnd, tone: tone, today: route.today).spokenLabel)
        }

        if let closed = page.pageStatus.spoken { parts.append(closed) }

        if let priority = PagePriority(stored: page.priority) {
            parts.append(String(localized: "\(priority.name) priority"))
        }

        if page.isRecurring { parts.append(String(localized: "Repeats")) }

        if showsFolder, let folder = store.folders.first(where: { $0.id == page.folderId }) {
            parts.append(folder.name)
        }

        return parts.joined(separator: ", ")
    }

    private var verbs: [PageVerbs.Verb] {
        PageVerbs(page: page, state: $actions, store: store, exports: exports).all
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
