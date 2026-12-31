import PhotosUI
import PikosCore
import PikosEditorBridge
import PikosSupport
import SwiftUI
import UIKit
import os

/// A page, open for editing.
///
/// The document is the shared Tiptap editor in a webview, so a page written here is byte-identical
/// to one written on the desktop. The native header above it gives its height back while the
/// document has the keyboard or a focus session runs, and returns when the bar's title is tapped.
struct EditorScreen: View {
    let pageId: String
    /// What the row or block it was opened from said, which the header shows until the page is read.
    let opening: PageFacts?

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(\.colorScheme) private var colorScheme
    @ScaledMetric(relativeTo: .callout) private var bodyTextSize: CGFloat = 16
    @Environment(\.openURL) private var openURL
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var page: Page?
    @State private var missing: Missing?
    @State private var selection = EditorSelection()
    @State private var assetsURL: URL?
    @State private var openedAt = ContinuousClock.now
    /// From the page being asked for to its words being in the editor. Nil until they are.
    @State private var timeToWords: Duration?
    @State private var typing = TypingTimes()
    @State private var isKeyboardVisible = false
    @State private var documentHasCaret = false
    /// The header asked back by tapping the bar's title. Cleared when the title and subtitle let go
    /// of the keyboard, the keyboard goes, or a focus session starts or stops.
    @State private var isHeaderRevealed = false
    @State private var focusStartedAt: Date?
    @State private var isPickingPhoto = false
    @State private var isEditingLink = false
    /// The link to another page being typed, nil when none is.
    @State private var typedPageLink: EditorBridge.IncomingPageLinkTypedPayload?
    @State private var wordCount: Int?
    @State private var reminders = PageReminders([])
    @State private var pickedPhoto: PhotosPickerItem?
    @FocusState private var headerFocus: EditorHeader.Field?
    /// Owned here rather than by the editor view, which is a value type
    /// recreated on every update and so cannot hold a live reference.
    @State private var controller = EditorController()
    @State private var openBody: OpenPageBody?
    @State private var pageSize = CGSize.zero
    /// The words a search opened this page at, until its editor is ready for them.
    @State private var wordsToFind: String?
    /// What is marked in the page, nil with nothing to step through.
    @State private var found: EditorBridge.IncomingFindResultPayload?
    /// Deleted from this screen's own menu, which leaves the page, so it isn't told it's in the trash.
    @State private var isLeaving = false

    private enum Missing {
        case deleted
        case unread
    }

    /// The width kept clear on each side of the bar's title, enough for a running focus timer and
    /// the page menu. The bar never shrinks its centre item, so without a cap a long title runs
    /// off both edges. The cap goes on the button's label, since the bar ignores a frame set on
    /// the button itself.
    private static let barSideRoom: CGFloat = 130

    var body: some View {
        Group {
            if missing == .unread {
                UnreadState(String(localized: "Couldn’t load this page")) { await load() }
            } else if missing == .deleted {
                EmptyState(String(localized: "Page unavailable"), systemImage: "doc.questionmark") {
                    Text("This page may have been deleted.")
                }
                .modifier(FillsAndScrolls())
            } else if let facts = page.map({ PageFacts($0) }) ?? unreadFacts {
                screen(facts)
            } else {
                ProgressView().appearsLate()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(.surfacePrimary)
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        // The store bumps its version after every write and every sync that lands. Facts are
        // re-read so the title and strip follow, and a body changed elsewhere is offered to the
        // editor once nothing typed is waiting to be saved.
        .onChange(of: store.dataVersion) { _, _ in
            Task { await reloadFacts() }
            openBody?.storedMayHaveChanged()
        }
        .onChange(of: scenePhase) { previous, phase in
            if phase == .active { openBody?.saveAgain() }

            let isLeaving = previous == .active
            guard isLeaving else { return }

            Task {
                await store.untilWritten {
                    await controller.flush()
                    await openBody?.settled()
                }
            }
        }
        // The list is not refreshed per keystroke (see WorkspaceStore), so once, on the way out.
        .onDisappear {
            Task {
                await holdWhatCouldNotBeSaved()
                await store.refresh()
            }
        }
    }

    private var unreadFacts: PageFacts? { route.hasRead(page: pageId) ? nil : opening }

    /// The page around its words, which are there once it has been read.
    @ViewBuilder
    private func screen(_ facts: PageFacts) -> some View {
        let canSave = page.map { store.canEdit($0) } ?? true
        let isTrashed = page?.isTrashed == true && !isLeaving
        let editable = canSave && !isTrashed

        VStack(spacing: 0) {
            if isTrashed {
                TrashedPageBar(pageId: pageId) { dismiss() }
            }

            if !canSave {
                // A surface that silently discards typing is worse than one that says why it cannot save.
                NoticeLabel(
                    text: String(localized: "This page was edited in a newer version of Pikos. Update to edit it."))
                    .padding(.horizontal, 20)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .noticeGround()
            }

            if !isHeaderHidden {
                EditorHeader(
                    page: facts, repeatLabel: store.repeatLabel(of: facts), actions: route.pageActionsBinding, reminders: $reminders,
                    focus: $headerFocus, pageHeight: pageSize.height,
                    onFocusBody: { if editable { controller.focus() } else { headerFocus = nil } })
                    // Otherwise the webview squeezes it, and at large text its lines overlap.
                    .fixedSize(horizontal: false, vertical: true)
                    .disabled(isTrashed)
                    .allowsHitTesting(page != nil)
                    .transition(chromeTransition(from: .top))
            }

            Group {
                if let page, let assetsURL {
                    editor(page, assetsURL: assetsURL, canSave: canSave, isEditable: editable)
                } else {
                    Color.clear
                }
            }
            .overlay {
                let isStarting = timeToWords == nil
                if isStarting { ProgressView().appearsLate() }
            }
        }
        // Inside the inset below, so the notice sits above the formatting bar.
        .noticeOverlay(onPage: pageId)
        // The formatting bar sits in the safe area's bottom inset, which the keyboard shrinks, so it
        // rides with the keyboard. Not a `.keyboard` toolbar item: that attaches to a SwiftUI text
        // field's input accessory, and the webview brings its own responder and accessory view.
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if editable && isDocumentFocused {
                Group {
                    if let typedPageLink {
                        PageLinkPicker(
                            link: typedPageLink, openPageId: pageId, controller: controller,
                            onWebAddress: { isEditingLink = true })
                    } else {
                        FormattingToolbar(
                            selection: selection,
                            controller: controller,
                            onInsertImage: { isPickingPhoto = true },
                            onEditLink: { isEditingLink = true },
                            onDismissKeyboard: { controller.blur() }
                        )
                    }
                }
                .background(.surfaceSecondary)
                .overlay(alignment: .top) {
                    Rectangle().fill(.borderSecondary).frame(height: 1)
                }
                .transition(chromeTransition(from: .bottom))
            } else if let found {
                FindBar(result: found, onStep: { controller.stepFind(back: $0) }, onClose: closeFind)
                    .transition(chromeTransition(from: .bottom))
            }
        }
        .background(.surfacePrimary)
        .linkPrompt(isPresented: $isEditingLink, selection: selection, controller: controller)
        .onGeometryChange(for: CGSize.self) { $0.size } action: { pageSize = $0 }
        .animation(reduceMotion ? nil : .snappy, value: isDocumentFocused)
        .animation(reduceMotion ? nil : .snappy, value: isHeaderHidden)
        .animation(reduceMotion ? nil : .snappy, value: isTrashed)
        .animation(reduceMotion ? nil : .snappy, value: found == nil)
        // The system picker runs out of process, so no photo-library permission is asked for.
        .photosPicker(isPresented: $isPickingPhoto, selection: $pickedPhoto, matching: .images)
        .onChange(of: pickedPhoto) { _, item in
            guard let item, let assetsURL else { return }
            pickedPhoto = nil
            Task {
                await PhotoInsert.insert(
                    item, into: assetsURL, pageId: pageId, controller: controller, store: store)
            }
        }
        .onReceive(
            NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)
        ) { _ in isKeyboardVisible = true }
        .onReceive(
            NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)
        ) { _ in
            isKeyboardVisible = false
            isHeaderRevealed = false
        }
        .onChange(of: isTrashed) { _, isTrashed in
            guard isTrashed else { return }
            controller.blur()
            headerFocus = nil
        }
        .onChange(of: focusStartedAt == nil) { _, _ in isHeaderRevealed = false }
        .onChange(of: headerFocus) { _, field in
            if field == nil { isHeaderRevealed = false }
        }
        .toolbarBackground(.surfacePrimary, for: .navigationBar)
        .toolbar {
            if isHeaderHidden {
                ToolbarItem(placement: .principal) {
                    Button(action: editTitle) {
                        Text(facts.title.isEmpty ? "Untitled" : facts.title)
                            .lineLimit(1)
                            .frame(maxWidth: max(0, pageSize.width - 2 * Self.barSideRoom))
                    }
                    .font(.headline)
                    .foregroundStyle(.textPrimary)
                    .accessibilityHint("Shows the header and edits the title")
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    PageActionsMenu(page: facts, state: route.pageActionsBinding, showsRename: false, reminders: $reminders) {
                        // The page is in the trash: back to wherever it was opened from.
                        isLeaving = true
                        dismiss()
                    }
                    if let page {
                        Divider()
                        PageInfoRows(page: page, words: wordCount)
                    }
                    #if DEBUG
                        if let timeToWords {
                            Divider()
                            Text("Page opened in \(Int(timeToWords / .milliseconds(1))) ms")
                        }
                        if typing.count > 0 {
                            Text(typing.summary)
                        }
                    #endif
                } label: {
                    Label("Page options", systemImage: "ellipsis")
                }
                .disabled(isTrashed)
                .tint(.textSecondary)
            }
        }
        .modifier(FocusTimer(pageId: pageId, title: facts.title, canStart: !isTrashed, startedAt: $focusStartedAt))
    }

    private func editor(_ page: Page, assetsURL: URL, canSave: Bool, isEditable: Bool) -> some View {
        EditorWebView(
            pageId: page.id,
            documentJSON: page.content,
            assetRoot: assetsURL,
            controller: controller,
            colorScheme: colorScheme,
            accentColor: Brand.linkHex(dark: colorScheme == .dark),
            bodyTextSize: bodyTextSize,
            isEditable: isEditable,
            // The three that `openBody` counts run in place, so it hears them in the editor's order
            // and has the last words once a flush returns. The rest hop to the main actor.
            onRestarted: {
                MainActor.assumeIsolated {
                    found = nil
                    typedPageLink = nil
                    return openBody?.editorRestarted() ?? page.content
                }
            },
            onDocumentChanged: { _, json, _ in
                // Typing still on its way when the page was trashed is kept for a restore.
                guard canSave else { return }
                MainActor.assumeIsolated { openBody?.typed(json) }
            },
            onSelectionChanged: { report in
                Task { @MainActor in selection = EditorSelection(report) }
            },
            onFocusChanged: { focused in
                Task { @MainActor in
                    documentHasCaret = focused
                    // Tapping in to write ends find, as clicking into the page does on the Mac.
                    if focused { closeFind() }
                }
            },
            onWordCount: { words in
                Task { @MainActor in wordCount = words }
            },
            onLinkTapped: { url in
                // The webview never navigates; the app decides, so a tapped link cannot
                // replace the editor with a web page.
                Task { @MainActor in open(url) }
            },
            onImageRequested: {
                Task { @MainActor in isPickingPhoto = true }
            },
            onPhotoAdded: { url, data in
                Task { @MainActor in
                    let path = PhotoInsert.store(data, into: assetsURL, pageId: pageId, store: store)
                    controller.photoStored(url: url, assetPath: path)
                }
            },
            onReady: {
                Task { @MainActor in
                    timeToWords = timeToWords ?? (.now - openedAt)
                    Waiting.ended(.openPage)
                    if let wordsToFind { controller.find(wordsToFind) }
                    wordsToFind = nil
                }
            },
            onInputTiming: { count, median, worst in
                Task { @MainActor in typing.add(count: count, medianMs: median, worstMs: worst) }
            },
            onReloadAnswered: { _, applied in
                MainActor.assumeIsolated { openBody?.answered(applied: applied) }
            },
            onFindResult: { result in
                Task { @MainActor in found = result.total > 0 ? result : nil }
            },
            onPageLinkTyped: { link in
                Task { @MainActor in typedPageLink = link }
            }
        )
    }

    private func closeFind() {
        guard found != nil else { return }

        found = nil
        controller.closeFind()
    }

    /// How the header and the formatting bar come and go. With Reduce Motion on, the fade carries its
    /// own animation because the layout around it jumps, and nothing fades out, since the document
    /// has already taken the space and the two would overlap.
    private func chromeTransition(from edge: Edge) -> AnyTransition {
        if reduceMotion {
            return .asymmetric(
                insertion: .opacity.animation(.easeInOut(duration: 0.15)), removal: .identity)
        }

        return .move(edge: edge).combined(with: .opacity)
    }

    private var isDocumentFocused: Bool {
        (isKeyboardVisible || documentHasCaret) && headerFocus == nil
    }

    private var isHeaderHidden: Bool {
        let isFocusing = focusStartedAt != nil
        let isEditingHeader = isKeyboardVisible && headerFocus != nil

        return (isDocumentFocused || (isFocusing && !isEditingHeader)) && !isHeaderRevealed
    }

    /// The focus moves on the next turn: the title field only exists once the header is drawn, and
    /// focus set on a field that isn't there yet is dropped.
    private func editTitle() {
        isHeaderRevealed = true
        Task { @MainActor in headerFocus = .title }
    }

    /// A link to another page is a step from this one, so Back returns here. Handed to the system it
    /// would replace the stack, or open another build of Pikos that takes the same links.
    private func open(_ url: URL) {
        if case .page(let linkedId, _)? = parseDeepLink(url: url.absoluteString) {
            route.open(page: linkedId)
        } else {
            openURL(url)
        }
    }

    private static let log = Logger(subsystem: "app.pikos", category: "editor")

    private func load() async {
        missing = nil
        openedAt = .now
        Waiting.started(.openPage)
        takeFindRequest()
        do {
            assetsURL = try WorkspaceLocation.assetsURL()
        } catch {
            Self.log.error(
                "opening \(pageId, privacy: .public) failed, the images folder is unreachable: \(FailureText.kind(error), privacy: .public)"
            )
            missing = .unread
            return
        }
        await store.saveUnsaved()
        #if DEBUG
            await Self.holdRead()
        #endif

        // Before the page, so its details are drawn once and nothing can change between its read and here.
        await store.ensureStarted()
        reminders = await store.reminders(pageId: pageId)
        let page: Page
        switch await store.readPage(id: pageId) {
        case .found(let loaded): page = loaded
        case .gone:
            missing = .deleted
            return
        case .failed:
            missing = .unread
            return
        }
        openBody = makeOpenBody(loaded: page.content)
        self.page = page
        route.didRead(page: pageId)

        await store.markOpened(pageId: pageId)

        if route.titleFocusPageId == pageId {
            route.titleFocusPageId = nil
            headerFocus = .title
        }
    }

    #if DEBUG
        /// A read made slow by a UI test, so it can look at the page before its words are there.
        private static func holdRead() async {
            guard let delay = ProcessInfo.processInfo.environment["PIKOS_PAGE_READ_DELAY_MS"].flatMap(Int.init)
            else { return }

            try? await Task.sleep(for: .milliseconds(delay))
        }
    #endif

    private func takeFindRequest() {
        guard let request = route.findRequest, request.pageId == pageId else { return }

        wordsToFind = request.words
        route.findRequest = nil
    }

    private func holdWhatCouldNotBeSaved() async {
        await openBody?.settled()
        openBody?.saveAgain()
        await openBody?.settled()
        guard let left = openBody?.unsaved else { return }

        store.holdUnsaved(PageEdit(content: left.typed, baseContent: left.base), pageId: pageId)
    }

    private func makeOpenBody(loaded: String) -> OpenPageBody {
        let (store, controller, pageId) = (store, controller, pageId)
        return OpenPageBody(
            loaded: loaded,
            save: { typed, base in await store.saveDocument(pageId: pageId, json: typed, base: base) },
            read: { await store.page(id: pageId)?.content },
            offer: { body, changesSeen in
                controller.reload(pageId: pageId, doc: body, changesSeen: changesSeen)
            })
    }

    /// Re-read the page and its reminders after a write or a sync, only once it has loaded: the
    /// first load owns the failure state, and a version bump mid-load must not flip a fine page to
    /// "deleted".
    private func reloadFacts() async {
        guard let page else { return }
        let latest: Page
        switch await store.readPage(id: pageId) {
        case .found(let found): latest = found
        case .gone:
            let wentBackToItsSeries = page.seriesId != nil
            if wentBackToItsSeries {
                dismiss()
            } else {
                self.page = nil
                missing = .deleted
            }
            return
        case .failed: return
        }

        self.page = latest
        reminders = await store.reminders(pageId: pageId)
    }
}

/// What the caret is currently inside, as the editor last reported it.
struct EditorSelection: Equatable {
    var marks: Set<String> = []
    var nodeType: String = "paragraph"
    var headingLevel = 0
    var linkHref = ""
    var isEmpty: Bool = true

    init() {}

    init(_ report: EditorBridge.IncomingSelectionChangedPayload) {
        marks = Set(report.marks)
        nodeType = report.nodeType
        headingLevel = report.headingLevel
        linkHref = report.linkHref
        isEmpty = report.isEmpty
    }

    /// A heading matches only at its own level, so one level is ticked, not all three.
    func isInside(_ block: EditorController.Block) -> Bool {
        guard nodeType == block.nodeType else { return false }

        if case .heading(let level) = block { return headingLevel == level }
        return true
    }
}

