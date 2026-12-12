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
    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route

    @State private var query = ""
    @State private var tokens: [SearchToken] = []
    @State private var results: SearchResults?
    @State private var showCompleted = false
    @State private var recents: [PageSummary] = []
    @State private var hasLoadedRecents = false
    @State private var knownTags: [String] = []
    @State private var isSearchActive = false
    @State private var hasActivated = false
    @State private var actions = PageActionState()

    private var fullQuery: String {
        (tokens.map(\.query) + [query.trimmingCharacters(in: .whitespaces)])
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    /// No `NavigationStack` of its own: it is pushed onto the one on `Route.path`.
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if fullQuery.isEmpty {
                    // All at once: recents landing under chips already drawn pushed them down while the keyboard rose.
                    if hasLoadedRecents { suggestedPages }
                } else {
                    matches
                }
            }
            .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.immediately)
        .background(.surfacePrimary)
        .navigationTitle("Search")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.surfacePrimary, for: .navigationBar)
        .searchable(
            text: $query, tokens: $tokens, isPresented: $isSearchActive, placement: Self.fieldPlacement,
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
        .pageActionSheets($actions)
        .noticeOverlay(on: .search)
        .onAppear {
            // The keyboard is up the first time search opens, as the desktop palette takes focus;
            // coming back from a page opened here leaves it down over the results.
            if !hasActivated {
                hasActivated = true
                isSearchActive = true
            }
            guard !route.searchPrefill.isEmpty else { return }
            query = route.searchPrefill
            route.searchPrefill = ""
        }
        .task {
            recents = await store.recentPages()
            hasLoadedRecents = true
            knownTags = await store.allTags()
        }
        .task(id: SearchRequest(query: fullQuery, includeCompleted: showCompleted, version: store.dataVersion)) {
            guard !fullQuery.isEmpty else {
                results = nil
                return
            }
            // Debounced by cancellation: each keystroke cancels the previous run.
            try? await Task.sleep(for: .milliseconds(150))
            guard !Task.isCancelled else { return }
            let found = await store.search(fullQuery, includeCompleted: showCompleted)
            guard !Task.isCancelled else { return }
            results = found
        }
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
    }

    // MARK: - Before typing

    @ViewBuilder
    private var suggestedPages: some View {
        if !recents.isEmpty {
            sectionLabel("Recent")
            ForEach(recents, id: \.id) { page in
                ResultRow(page: PageFacts(page), titleTerms: [], detail: nil, actions: $actions)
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
                    tokens.append(token)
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
                    detail: hit.detail(terms: results.terms), actions: $actions)
            }

            if results.hits.isEmpty && results.completedCount == 0 && fullQuery.count >= 2 {
                Text("No pages found")
                    .font(.pkBodySm)
                    .foregroundStyle(.textTertiary)
                    .frame(maxWidth: .infinity)
                    .padding(.top, 48)
            }

            completedToggle(results)
        }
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
                showCompleted.toggle()
            } label: {
                Label(
                    "\(showCompleted ? "Hide" : "Show") completed (\(results.completedCount))",
                    systemImage: showCompleted ? "chevron.up" : "chevron.down")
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
        let words = query.split(separator: " ").map(String.init)
        if let last = words.last, !last.isEmpty {
            let matching = completions(for: last)
            if !matching.isEmpty {
                sectionLabel("Narrow to")
                FlowLayout {
                    ForEach(matching) { token in
                        Button {
                            tokens.append(token)
                            query = words.dropLast().joined(separator: " ")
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

    private func completions(for word: String) -> [SearchToken] {
        let lower = word.lowercased()
        let value = lower.split(separator: ":", maxSplits: 1).last.map(String.init) ?? lower
        let operatorName = lower.contains(":") ? String(lower.split(separator: ":").first ?? "") : nil
        return narrowingTokens.filter { token in
            guard !tokens.contains(token) else { return false }
            if let operatorName {
                return token.operatorName == operatorName
                    && (value.isEmpty || token.label.lowercased().contains(value))
            }
            return token.label.lowercased().contains(lower) || token.operatorName.hasPrefix(lower)
        }
        .prefix(12)
        .map { $0 }
    }
}

// MARK: - Tokens

/// One operator as a chip: what the field shows, and what the workspace is sent.
struct SearchToken: Identifiable, Hashable {
    let operatorName: String
    let value: String
    let label: String
    let systemImage: String
    var dot: Color?

    var id: String { query }

    /// Quoted, so the grammar reads a name past its first space. It has no way to escape a quote, so
    /// a name holding one is sent by its first word.
    var query: String {
        let canBeQuoted = !value.contains("\"")
        let firstWord = value.split(separator: " ").first.map(String.init) ?? value

        return canBeQuoted ? "\(operatorName):\"\(value)\"" : "\(operatorName):\(firstWord)"
    }

    static let fixed: [SearchToken] = [
        SearchToken(operatorName: "is", value: "open", label: String(localized: "Open"), systemImage: "circle"),
        SearchToken(operatorName: "is", value: "done", label: String(localized: "Completed"), systemImage: TaskSymbol.done),
        SearchToken(operatorName: "is", value: "scheduled", label: String(localized: "Scheduled"), systemImage: "calendar"),
        SearchToken(operatorName: "due", value: "today", label: String(localized: "Due today"), systemImage: "sun.max"),
        SearchToken(operatorName: "due", value: "week", label: String(localized: "Next 7 days"), systemImage: "calendar.badge.clock"),
        SearchToken(operatorName: "priority", value: "urgent", label: String(localized: "Urgent"), systemImage: "flag"),
        SearchToken(operatorName: "priority", value: "high", label: String(localized: "High priority"), systemImage: "flag"),
    ]

    static func folder(_ folder: Folder) -> SearchToken {
        SearchToken(
            operatorName: "folder", value: folder.name, label: folder.name, systemImage: "folder",
            dot: Color(hex: folder.color) ?? .textDisabled)
    }

    static func tag(_ tag: String) -> SearchToken {
        SearchToken(operatorName: "tag", value: tag, label: tag, systemImage: "number")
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
    @Binding var actions: PageActionState

    private var displayTitle: String { page.title.isEmpty ? String(localized: "Untitled") : page.title }

    var body: some View {
        let titleLine = AnyLayout.titleAndDate(at: typeSize)
        HStack(alignment: .top, spacing: 0) {
            CompletionToggle(pageTitle: page.title, isDone: page.isDone, priority: PagePriority(stored: page.priority)) { done in
                Task { await store.setStatus(pageId: page.id, done: done) }
            }
            Button {
                route.open(page: page.id)
            } label: {
                VStack(alignment: .leading, spacing: 3) {
                    titleLine {
                        HStack(alignment: .firstTextBaseline, spacing: 4) {
                            PriorityWithoutColor(page.priority, isDone: page.isDone)
                            Text(highlighted(displayTitle, terms: titleTerms, font: .pkBodyMedium))
                                .foregroundStyle(page.isDone ? Color.textTertiary : Color.textPrimary)
                                .lineLimit(2)
                        }
                        .font(.pkBody)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        if let scheduledStart = page.scheduledStart {
                            ScheduleLabel(
                                iso: scheduledStart, end: page.scheduledEnd,
                                tone: .row(
                                    start: scheduledStart, isDone: page.isDone, isNextDue: false,
                                    today: DayLabel.today(now: route.today)),
                                today: route.today)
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
                [detail?.text, page.isDone ? String(localized: "Completed") : nil]
                    .compactMap { $0 }
                    .joined(separator: ", "))
        }
        .padding(.leading, 8)
        .contentShape(Rectangle())
        .modifier(
            SpokenPageRow(page: page, detail: detail?.text, actions: $actions) { route.open(page: page.id) })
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

    var highlightsTitle: Bool { matchSource == "title" || matchSource == "both" }

    /// The second line, chosen as the desktop chooses it: the subtitle when that
    /// is what matched, the passage when the body did, and otherwise the page's
    /// own facts so a title match still says which page it is.
    func detail(terms: [String]) -> Detail? {
        if matchSource == "subtitle", let subtitle, !subtitle.isEmpty {
            return Detail(text: SearchHighlight.leadIn(subtitle, terms: terms), terms: terms)
        }
        if matchSource == "content" || matchSource == "both", !excerpt.isEmpty {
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
