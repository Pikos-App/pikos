import PikosCore
import PikosSupport
import SwiftUI

/// Search over titles, page bodies and the things a page is, shaped like the desktop's palette.
///
/// Plain words go to SQLite's FTS5; a query carrying an operator (`tag:`, `folder:`, `is:`,
/// `priority:`, `due:`) becomes a structured query. Nothing here parses the grammar: it is one
/// function in Rust shared with the desktop, so "is:open" cannot mean two things. On a phone the
/// operators are chips: tapping one puts a token in the field, and the query sent is the tokens'
/// operators followed by the typed words.
struct SearchScreen: View {
    @Bindable var draft: Route.SearchDraft

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route

    @State private var results: SearchResults?
    @State private var isUnread = false
    @State private var attempts = 0
    @State private var recents: [PageSummary] = []
    @State private var hasLoadedRecents = false
    @State private var knownTags: [String] = []
    @State private var isSearchActive = false

    private var fullQuery: String {
        (draft.tokens.map(\.query) + [draft.query.trimmingCharacters(in: .whitespaces)])
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    /// No `NavigationStack` of its own: it is pushed onto the one on `Route.path`.
    var body: some View {
        Group {
            if isUnread {
                UnreadState(String(localized: "Couldn’t search your pages")) { attempts += 1 }
            } else {
                pageList
            }
        }
        .background(.surfacePrimary)
        .navigationTitle("Search")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.surfacePrimary, for: .navigationBar)
        .searchable(
            text: $draft.query, tokens: $draft.tokens, isPresented: $isSearchActive, placement: Self.fieldPlacement,
            prompt: "Search pages"
        ) { token in
            Label(token.label, systemImage: token.systemImage)
        }
        .keepsNavigationBarWhileSearching()
        // The field's own close button leaves search, rather than leaving a screen with nothing to do.
        // A turn later, because a path change made during the field's own dismissal is dropped.
        .onChange(of: isSearchActive) { wasActive, isActive in
            if wasActive && !isActive { Task { route.closeSearch() } }
        }
        .noticeOverlay(onSearch: draft)
        .onAppear {
            // The keyboard is up the first time search opens, as the desktop palette takes focus;
            // coming back from a page opened here leaves it down over the results.
            if !draft.hasActivated {
                draft.hasActivated = true
                isSearchActive = true
            }
        }
        .task {
            recents = await store.recentPages()
            hasLoadedRecents = true
            knownTags = await store.allTags()
        }
        .task(id: SearchRequest(query: fullQuery, includeCompleted: draft.showsCompleted, version: store.dataVersion, attempts: attempts)) {
            guard !fullQuery.isEmpty else {
                results = nil
                isUnread = false
                return
            }
            // Debounced by cancellation: each keystroke cancels the previous run.
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            let asked = ContinuousClock.now
            let found = await store.search(fullQuery, includeCompleted: draft.showsCompleted)
            guard !Task.isCancelled else { return }
            results = found
            isUnread = found == nil
            if found != nil { Waiting.record(.search, since: asked) }
        }
    }

    /// A `List`, since only its rows take a swipe.
    private var pageList: some View {
        List {
            Group {
                if !fullQuery.isEmpty {
                    matches
                } else if hasLoadedRecents {
                    // All at once: recents landing under chips already drawn pushed them down while the keyboard rose.
                    suggestedPages
                } else {
                    waiting
                }
            }
            .listRowInsets(EdgeInsets())
            .listRowSeparator(.hidden)
            .listRowBackground(Color.surfacePrimary)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, 0)
        .contentMargins(.bottom, 24, for: .scrollContent)
        .scrollDismissesKeyboard(.immediately)
    }

    private var waiting: some View {
        ProgressView()
            .appearsLate()
            .frame(maxWidth: .infinity)
            .padding(.top, 48)
    }

    /// At the bottom on iOS 26, in thumb reach, where Mail and Notes put it; in the navigation bar before.
    private static var fieldPlacement: SearchFieldPlacement {
        if #available(iOS 26.0, *) { return .toolbar }
        return .navigationBarDrawer(displayMode: .always)
    }

    /// Keyed on the data version too, so ticking a result re-reads the list it is in.
    private struct SearchRequest: Equatable {
        let query: String
        let includeCompleted: Bool
        let version: Int
        let attempts: Int
    }

    // MARK: - Before typing

    @ViewBuilder
    private var suggestedPages: some View {
        if !recents.isEmpty {
            sectionLabel("Recent")
            ForEach(recents, id: \.id) { page in
                ResultRow(page: PageFacts(page), titleTerms: [], detail: nil, actions: route.pageActionsBinding)
            }
        } else {
            sectionLabel("Recent")
            Text("No recent pages")
                .font(.pkBodySm)
                .foregroundStyle(.textTertiary)
                .padding(.horizontal, 20)
                .padding(.vertical, 8)
        }

        sectionLabel("Narrow to")
        FlowLayout {
            ForEach(narrowingTokens) { token in
                Button {
                    draft.tokens.append(token)
                } label: {
                    Pill(title: token.label, systemImage: token.dot == nil ? token.systemImage : nil, dot: token.dot)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 4)
    }

    /// Every token worth a tap: the states, the reader's folders in their colours, and their tags.
    private var narrowingTokens: [SearchToken] {
        SearchToken.fixed
            + store.fileableFolders.map { SearchToken.folder($0) }
            + knownTags.prefix(12).map { SearchToken.tag($0) }
    }

    private func sectionLabel(_ title: LocalizedStringKey) -> some View {
        Text(title)
            .sectionLabelStyle()
            .padding(.horizontal, 20)
            .padding(.top, 20)
            .padding(.bottom, 6)
            .accessibilityAddTraits(.isHeader)
    }

    // MARK: - Results

    @ViewBuilder
    private var matches: some View {
        suggestions

        if let results {
            ForEach(results.hits, id: \.pageId) { hit in
                ResultRow(
                    page: PageFacts(hit), titleTerms: hit.highlightsTitle ? results.terms : [],
                    detail: hit.detail(terms: results.terms),
                    wordsToFind: hit.matchedInBody ? results.searchedText : "", actions: route.pageActionsBinding)
            }

            if let note = note(on: results) {
                Text(note)
                    .font(.pkBodySm)
                    .foregroundStyle(.textTertiary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, 20)
                    .padding(.top, results.hits.isEmpty ? 48 : 12)
            }

            completedToggle(results)
        } else {
            waiting
        }
    }

    /// What the rows alone don't say: why there are none, or that they aren't every match.
    private func note(on results: SearchResults) -> LocalizedStringKey? {
        if results.onlyClosest { return "Only the closest matches are shown. Add a word to find others." }
        guard results.hits.isEmpty && results.completedCount == 0 else { return nil }

        return fullQuery.count < 2 ? "Type another letter to search" : "No pages found"
    }

    /// The desktop's quiet line under the results. A search that asked for finished pages already
    /// has them, so it says so instead of offering to hide them.
    @ViewBuilder
    private func completedToggle(_ results: SearchResults) -> some View {
        if results.askedForCompleted {
            Text("Showing completed pages")
                .font(.pkBodySm)
                .foregroundStyle(.textTertiary)
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
        } else if results.completedCount > 0 {
            Button {
                draft.showsCompleted.toggle()
            } label: {
                Label(
                    "\(draft.showsCompleted ? "Hide" : "Show") completed (\(results.completedCount))",
                    systemImage: draft.showsCompleted ? "chevron.up" : "chevron.down")
                    .font(.pkUI)
                    .foregroundStyle(.textAction)
                    .padding(.horizontal, 20)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressableRowStyle())
        }
    }

    // MARK: - Completions

    /// Tokens for the word being typed, from the reader's own folders and tags and the fixed states.
    /// Drawn as the same pills as "Narrow to", not through `searchSuggestions`: the system's list
    /// covers the results on a black ground the theme cannot reach.
    @ViewBuilder
    private var suggestions: some View {
        let words = draft.query.split(separator: " ").map(String.init)
        if let last = words.last, !last.isEmpty {
            let matching = SearchToken.completions(for: last, from: narrowingTokens, without: draft.tokens)
            if !matching.isEmpty {
                sectionLabel("Narrow to")
                FlowLayout {
                    ForEach(matching) { token in
                        Button {
                            draft.tokens.append(token)
                            draft.query = words.dropLast().joined(separator: " ")
                        } label: {
                            Pill(
                                title: token.label, systemImage: token.dot == nil ? token.systemImage : nil,
                                dot: token.dot)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 4)
                .padding(.bottom, 8)
            }
        }
    }
}

// MARK: - Tokens

private extension SearchToken {
    static func folder(_ folder: Folder) -> SearchToken {
        SearchToken(
            operatorName: "folder", value: folder.name, label: folder.name, systemImage: "folder",
            dot: Color(hex: folder.color) ?? .textDisabled)
    }
}

// MARK: - Row

/// One page in the results or the recents: the list's row, with its checkbox, date and hold menu,
/// at search's size, so a page found can be ticked or moved where it was found.
private struct ResultRow: View {
    @Environment(Route.self) private var route
    @Environment(WorkspaceStore.self) private var store
    @Environment(\.dynamicTypeSize) private var typeSize

    let page: PageFacts
    let titleTerms: [String]
    let detail: SearchHit.Detail?
    /// What to scroll the page to, empty for one its body didn't match.
    var wordsToFind = ""
    @Binding var actions: PageActionState

    private var status: PageStatus {
        store.shownStatus(of: page.id, start: page.scheduledStart, stored: page.pageStatus)
    }

    private var displayTitle: String { page.title.isEmpty ? String(localized: "Untitled") : page.title }

    var body: some View {
        // The page on now changes as times pass.
        TimelineView(.everyMinute) { context in
            row(dateTone: dateTone(at: context.date))
        }
    }

    private func dateTone(at now: Date) -> RowDateTone {
        guard let start = page.scheduledStart else { return .quiet }

        return .row(
            start: start, end: page.scheduledEnd, isClosed: status.isClosed, isNextDue: false,
            now: WallClockDay.instant(from: now))
    }

    private func open() {
        let source = PageSource.searchResult(page.id)

        if wordsToFind.isEmpty {
            route.open(page: page.id, from: source, showing: page)
        } else {
            route.open(page: page.id, atWords: wordsToFind, from: source, showing: page)
        }
    }

    private func row(dateTone: RowDateTone) -> some View {
        let titleLine = AnyLayout.titleAndDate(at: typeSize)
        return HStack(alignment: .top, spacing: 0) {
            CompletionToggle(pageTitle: page.title, status: status, priority: PagePriority(stored: page.priority)) { _ in
                Task { await OccurrenceActions.toggleDone(page, asking: $actions, in: store) }
            }
            Button(action: open) {
                VStack(alignment: .leading, spacing: 3) {
                    titleLine {
                        HStack(alignment: .firstTextBaseline, spacing: 4) {
                            PriorityWithoutColor(page.priority, isClosed: status.isClosed)
                            Text(highlighted(displayTitle, terms: titleTerms, font: .pkHeadingSm))
                                .foregroundStyle(status.isClosed ? Color.textTertiary : Color.textPrimary)
                                .lineLimit(2)
                        }
                        .font(.pkHeadingSm)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        if let scheduledStart = page.scheduledStart {
                            ScheduleLabel(
                                iso: scheduledStart, end: page.scheduledEnd, tone: dateTone, today: route.today)
                        }
                    }
                    if let detail {
                        Text(highlighted(detail.text, terms: detail.terms, font: .system(.subheadline, weight: .medium)))
                            .font(.pkBodySm)
                            .foregroundStyle(.textTertiary)
                            .lineLimit(1)
                    }
                }
                .padding(.trailing, 20)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableRowStyle())
            .accessibilityLabel(displayTitle)
            .accessibilityValue(
                [detail?.text, status.spoken]
                    .compactMap { $0 }
                    .joined(separator: ", "))
        }
        .padding(.leading, 8)
        .contentShape(Rectangle())
        .pageSource(.searchResult(page.id))
        .modifier(
            SpokenPageRow(
                page: page, detail: detail?.text, dateTone: dateTone, actions: $actions, onActivate: open))
        .modifier(PageRowSwipe(page: page, actions: $actions))
        .contextMenu { PageActionsMenu(page: page, state: $actions) }
    }

    private func highlighted(_ text: String, terms: [String], font: Font) -> AttributedString {
        SearchHighlight.attributed(text, terms: terms) {
            $0.foregroundColor = .textAction
            $0.font = font
        }
    }
}

// MARK: - What a hit shows

extension SearchHit {
    struct Detail {
        let text: String
        /// Empty when the line is the page's facts rather than matched text.
        let terms: [String]
    }

    var matchedInBody: Bool { matchSource == "content" || matchSource == "both" }
    var highlightsTitle: Bool { matchSource == "title" || matchSource == "both" }

    /// The second line, chosen as the desktop chooses it: the subtitle when that
    /// is what matched, the passage when the body did, and otherwise the page's
    /// own facts so a title match still says which page it is.
    func detail(terms: [String]) -> Detail? {
        if matchSource == "subtitle", let subtitle, !subtitle.isEmpty {
            return Detail(text: SearchHighlight.leadIn(subtitle, terms: terms), terms: terms)
        }
        if matchedInBody, !excerpt.isEmpty {
            return Detail(text: SearchHighlight.leadIn(excerpt, terms: terms), terms: terms)
        }
        let summary = facts
        return summary.isEmpty ? nil : Detail(text: summary, terms: [])
    }

    private var facts: String {
        // No date: the row already prints it at the trailing edge.
        var parts: [String] = []
        if let priority = PagePriority(rawValue: priority) {
            parts.append(priority.name)
        }
        if !tags.isEmpty {
            parts.append(tags.map { "#\($0)" }.joined(separator: " "))
        }
        if !parts.isEmpty { return parts.joined(separator: " · ") }
        if let subtitle, !subtitle.isEmpty { return subtitle }
        return contentPreview
    }
}

// MARK: - Presentation

private extension View {
    /// The bar hiding as the field activates slid the results up just after search opened.
    @ViewBuilder
    func keepsNavigationBarWhileSearching() -> some View {
        if #available(iOS 17.1, *) {
            searchPresentationToolbarBehavior(.avoidHidingContent)
        } else {
            self
        }
    }
}
