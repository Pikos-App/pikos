import PikosCore
import PikosSupport
import SwiftUI

/// A page drawn on a calendar, timed or all-day, as one element that says what it is and
/// carries the verbs its hold menu has.
struct SpokenCalendarBlock: ViewModifier {
    let entry: CalendarEntry
    let source: PageSource
    /// The weekday or weekdays it's on, where more than one day is on screen.
    var day: String?
    var continuesBefore = false
    var continuesAfter = false
    @Binding var actions: PageActionState

    @Environment(WorkspaceStore.self) private var store
    @Environment(ExportStore.self) private var exports
    @Environment(Route.self) private var route

    func body(content: Content) -> some View {
        content
            .accessibilityElement(children: .combine)
            .accessibilityLabel(label)
            .accessibilityInputLabels([BlockSpeech.title(of: entry)])
            .accessibilityAddTraits(.isButton)
            // Without it VoiceOver's double tap lands on the block's middle, which on a narrow one is its checkbox.
            .accessibilityAction(.default) { route.open(entry, from: source) }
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

    private var verbs: [PageVerbs.Verb] {
        let open = PageVerbs.Verb(name: String(localized: "Open")) { route.open(entry, from: source) }

        return [open] + PageVerbs(page: PageFacts(entry), state: $actions, store: store, exports: exports).all
    }
}
