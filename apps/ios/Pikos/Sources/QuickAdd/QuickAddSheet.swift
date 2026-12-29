import PhotosUI
import PikosCore
import PikosEditorBridge
import PikosSupport
import SwiftUI
import UIKit
import os

/// Create a page without leaving the list.
///
/// The line is parsed as it is typed, by the same Rust parser the desktop's is graded against, so
/// a line means the same thing on both. The parse fills in the chips, and touching a chip wins:
/// once a date is picked by hand, a later keystroke will not move it. The date, the time and the
/// repeat are the open page's three controls, and open the same sheets (`PKOS-0256`).
///
/// The words the parser read are coloured where they were typed, so whatever stays in the ordinary
/// colour is the title that will be saved. A parser that quietly takes half a sentence for a date
/// is worse than one that misses it.
///
/// It opens on the view it was opened from (a folder, the day the calendar shows), and anything
/// typed in the line still overrules the view.
///
/// Under the line are the page's subtitle and the page editor itself, so a page is written here as
/// it would be once open, and nothing is stored until Add (`PKOS-0224`).
struct QuickAddSheet: View {
    @Environment(WorkspaceStore.self) private var store
    @Environment(SettingsStore.self) private var settings
    @Environment(\.dismiss) private var dismiss
    @Environment(Route.self) private var route
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorScheme) private var colorScheme
    @ScaledMetric(relativeTo: .callout) private var bodyTextSize: CGFloat = 16
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.shellLayout) private var layout

    /// Added or cancelled. A sheet swiped away without either keeps what was written as a draft for
    /// the next open, so a sentence is never lost to a stray swipe.
    @State private var isFinished = false

    @State private var line: String
    @State private var subtitle: String
    /// The editor's body, nil while it is blank.
    @State private var document: String?
    @State private var controller = EditorController()
    @State private var assetsURL: URL?
    @State private var selection = EditorSelection()
    @State private var isKeyboardVisible = false
    @State private var documentHasCaret = false
    @State private var contentHeight: CGFloat = 0
    @State private var isLineFocused = false
    @FocusState private var isSubtitleFocused: Bool
    @State private var isPickingPhoto = false
    @State private var isEditingLink = false
    @State private var pickedPhoto: PhotosPickerItem?
    @State private var folderId: String?
    /// The date and time chips' pick, nil for No date. Read only once `scheduleIsManual`.
    @State private var pickedSchedule: PageSchedule?
    @State private var scheduleIsManual = false
    @State private var isSaving = false
    /// Set once the user touches a control, after which the parse stops steering it.
    @State private var folderIsManual = false
    /// What the parse last wrote into the folder picker. It writes to the same control the user
    /// does and `onChange` cannot tell the two apart: it fires on the next update pass, so a flag
    /// raised around the write is already lowered. Comparing the new value against what the parse
    /// put there does not depend on when the handler runs.
    @State private var appliedFolderId: String?
    @State private var parsed: ParsedLine?
    /// The priority, from the line or from the chip. Manual once the chip has been used.
    @State private var priority: Priority?
    @State private var priorityIsManual = false
    /// The repeat chip's pick, which overrules one the line asked for, as on the desktop.
    @State private var pickedRrule: String?
    @State private var repeatIsManual = false
    @State private var sheet: ChipSheet?
    /// True until a chip's sheet has fully gone, when the field that had the keyboard gets it back.
    @State private var isUnderASheet = false
    @State private var lineKeyboard = QuickAddField.Keyboard()
    @State private var subtitleHadFocus = false
    /// Tags from the chip, on top of the line's, and the line's tags the chip took off.
    @State private var manualTags: [String] = []
    @State private var droppedTags: Set<String> = []
    @State private var knownTags: [String] = []
    /// The picks that came back with a kept draft, until its words are replaced.
    @State private var heldPicks: Route.QuickAddPicks?

    /// `draft`'s line, from a `pikos://quick-add` link or a sheet swiped away, is parsed on
    /// appearance, as if typed. `prefillDate` arrives from a long press on a calendar slot and
    /// counts as a choice already made: a date the line happens to mention does not move it.
    init(
        draft: Route.QuickAddDraft = .init(), prefillDate: Date? = nil, prefillMinutes: Int? = nil,
        context: Route.QuickAddContext = .init()
    ) {
        _line = State(initialValue: draft.line)
        _subtitle = State(initialValue: draft.subtitle)
        _document = State(initialValue: draft.document)
        if let picks = draft.picks {
            _pickedSchedule = State(initialValue: picks.schedule?.value)
            _scheduleIsManual = State(initialValue: picks.schedule != nil)
            _pickedRrule = State(initialValue: picks.rrule?.value)
            _repeatIsManual = State(initialValue: picks.rrule != nil)
            _priority = State(initialValue: picks.priority?.value.flatMap(PagePriority.init(rawValue:))?.value)
            _priorityIsManual = State(initialValue: picks.priority != nil)
            _folderId = State(initialValue: picks.folderId?.value)
            _folderIsManual = State(initialValue: picks.folderId != nil)
            _manualTags = State(initialValue: picks.tags)
            _droppedTags = State(initialValue: Set(picks.droppedTags))
            _heldPicks = State(initialValue: picks)
        }
        let isLineAlone = draft.subtitle.isEmpty && draft.document == nil
        selectsLine = !draft.line.isEmpty && draft.picks != nil && isLineAlone
        self.initialDocument = draft.document ?? plainTextToDocument(text: "")
        self.context = context
        if let prefillDate {
            let end = prefillMinutes.map { prefillDate.addingTimeInterval(TimeInterval($0 * 60)) }
            _pickedSchedule = State(
                initialValue: PageSchedule(
                    start: WallClockDay.instant(from: prefillDate), end: end.map(WallClockDay.instant(from:))))
            _scheduleIsManual = State(initialValue: true)
        }
    }

    private let context: Route.QuickAddContext
    /// A kept line opens selected, so typing replaces it. Not one with a subtitle or a body, which
    /// would stay behind under the new words.
    private let selectsLine: Bool
    /// What the editor loads. The editor owns its body once loaded, so this is read once.
    private let initialDocument: String

    /// The editor has no page id until Add, and needs one to load a body.
    private static let draftPageId = "quick-add-draft"

    private static let log = Logger(subsystem: "app.pikos", category: "quick-add")

    private var preferredFolderId: String? {
        switch context.filing {
        case .asSettings: settings.defaultFolderID
        case .inbox: nil
        case .folder(let id): id
        }
    }

    private enum ChipSheet: String, Identifiable {
        case date
        case time
        case repeats

        var id: String { rawValue }
    }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("New page")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { finish() }
                            .keyboardShortcut(.cancelAction)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Add") { Task { await save() } }
                            .keyboardShortcut(.return)
                            .disabled(!canSave)
                    }
                }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(.surfaceElevated)
        .presentationCornerRadius(20)
        .interactiveDismissDisabled(isSaving)
        // A sheet on its way out leaves the failure to the root, or the alert would go with it.
        .failureAlert(isHeld: isSaving || isFinished)
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 0) {
            QuickAddField(
                text: $line,
                parsedTitle: parsed?.hasAnything == true ? parsed?.title : nil,
                priority: parsed?.priority,
                focusOnAppear: true,
                selectsOnAppear: selectsLine,
                keyboard: lineKeyboard,
                onSubmit: { Task { await save() } },
                onFocusChange: { isLineFocused = $0 }
            )
            .onChange(of: line) { before, after in
                dropHeldPicks(from: before, to: after)
                reparse()
            }
            .padding(.horizontal, 20)
            .padding(.top, 4)
            .padding(.bottom, 8)
            .layoutPriority(1)

            if let parsed, parsed.hasAnything {
                ExtrasRow(parsed: parsed, unmatchedFolder: unmatchedFolder)
                    .padding(.horizontal, 20)
                    .padding(.bottom, parsed.hasExtras || unmatchedFolder != nil ? 8 : 0)
                    .transition(.opacity)
            }

            TextField(
                "Add a subtitle", text: $subtitle.returnSubmits { controller.focus() },
                prompt: .placeholder("Add a subtitle"), axis: .vertical
            )
            .font(.pkBody)
            .foregroundStyle(.textSecondary)
            .lineLimit(1...3)
            .focused($isSubtitleFocused)
            .submitLabel(.next)
            .accessibilityLabel("Subtitle")
            .padding(.horizontal, 20)
            .padding(.bottom, 4)

            if let assetsURL {
                editor(assetsURL: assetsURL)
            } else {
                Spacer(minLength: 0)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { footer }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
        .background(.surfaceElevated)
        .animation(reduceMotion ? nil : .pkQuick, value: parsed?.hasAnything)
        .animation(reduceMotion ? nil : .snappy, value: isDocumentFocused)
        .linkPrompt(isPresented: $isEditingLink, selection: selection, controller: controller)
        .sheet(item: $sheet, onDismiss: uncover) { chipSheet($0) }
        .photosPicker(isPresented: $isPickingPhoto, selection: $pickedPhoto, matching: .images)
        .onChange(of: pickedPhoto) { _, item in
            guard let item, let assetsURL else { return }
            pickedPhoto = nil
            Task {
                await PhotoInsert.insert(
                    item, into: assetsURL, pageId: Self.draftPageId, controller: controller,
                    store: store)
            }
        }
        .onReceive(
            NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)
        ) { _ in isKeyboardVisible = true }
        .onReceive(
            NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)
        ) { _ in isKeyboardVisible = false }
        .onChange(of: folderId) { _, new in
            if new != appliedFolderId { folderIsManual = true }
        }
        .onAppear {
            do {
                assetsURL = try WorkspaceLocation.assetsURL()
            } catch {
                Self.log.error(
                    "quick add has no editor, the images folder is unreachable: \(FailureText.kind(error), privacy: .public)"
                )
                store.failure = FailureNotice(doing: "open the page editor", error: error)
            }
            let isFolderGone = folderId.map { id in !store.fileableFolders.contains { $0.id == id } } ?? false
            if isFolderGone && !store.isLoading {
                folderId = nil
                folderIsManual = false
            }
            // Applied through `appliedFolderId` so "~work" in the line still wins over the view's folder.
            if !folderIsManual, let preferred = preferredFolderId,
                store.fileableFolders.contains(where: { $0.id == preferred })
            {
                folderId = preferred
                appliedFolderId = preferred
            }
            // A prefill never fired `onChange`, so it has not been read yet.
            if !line.isEmpty { reparse() }
        }
        .task { knownTags = await store.allTags() }
        .saveWhileTyping(draft) {
            // Until the page is written, the draft on disk is the only copy a kill leaves.
            guard !isFinished else { return }
            keepDraft()
        }
        .onChange(of: scenePhase) { previous, _ in
            let isLeaving = previous == .active
            guard isLeaving else { return }

            keepDraft()
            // The editor reports its last words a moment late, so they are asked for and kept too.
            Task {
                await controller.flush()
                keepDraft()
            }
        }
        .onDisappear {
            route.quickAddDraft = draft
            keepDraft()
        }
    }

    private var draft: Route.QuickAddDraft {
        let hasWords = !line.isEmpty || !subtitle.isEmpty || document != nil
        guard hasWords && !isFinished else { return .init() }

        return .init(line: line, subtitle: subtitle, document: document, picks: picks)
    }

    private var picks: Route.QuickAddPicks {
        .init(
            schedule: scheduleIsManual ? .init(value: pickedSchedule) : nil,
            rrule: repeatIsManual ? .init(value: pickedRrule) : nil,
            priority: priorityIsManual ? .init(value: priorityLevel?.stored) : nil,
            folderId: folderIsManual ? .init(value: folderId) : nil,
            tags: manualTags, droppedTags: droppedTags.sorted())
    }

    /// Lets go of the picks that came back with a draft once its words are replaced, since they were
    /// about the old page. One picked since the sheet opened stays.
    private func dropHeldPicks(from before: String, to after: String) {
        let isCleared = after.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let isTypedOver = after.count == 1 && before.count > 2
        let isReplaced = isCleared || isTypedOver
        guard let held = heldPicks, isReplaced else { return }

        heldPicks = nil
        let now = picks
        if now.schedule == held.schedule {
            pickedSchedule = nil
            scheduleIsManual = false
        }
        if now.rrule == held.rrule {
            pickedRrule = nil
            repeatIsManual = false
        }
        if now.priority == held.priority { priorityIsManual = false }
        if now.folderId == held.folderId && folderIsManual {
            folderId = preferredFolderId
            appliedFolderId = preferredFolderId
            folderIsManual = false
        }
        manualTags.removeAll { held.tags.contains($0) }
        droppedTags.subtract(held.droppedTags)
    }

    /// Leaves the router's copy alone: the open sheet is built from it, and a new one would reload
    /// the editor under the reader.
    private func keepDraft() {
        do {
            let isBlank = draft == .init()
            if isBlank { try Route.QuickAddDraft.file.clear() } else { try Route.QuickAddDraft.file.save(draft) }
        } catch {
            Self.log.error("couldn't keep the draft for next time: \(FailureText.kind(error), privacy: .public)")
        }
    }

    /// Clears the draft before the sheet slides away, or a kill meanwhile would offer an added page again.
    private func finish() {
        isFinished = true
        keepDraft()
        dismiss()
    }

    private func editor(assetsURL: URL) -> some View {
        EditorWebView(
            pageId: Self.draftPageId,
            documentJSON: initialDocument,
            assetRoot: assetsURL,
            controller: controller,
            colorScheme: colorScheme,
            accentColor: Brand.linkHex(dark: colorScheme == .dark),
            bodyTextSize: bodyTextSize,
            onRestarted: { MainActor.assumeIsolated { document ?? plainTextToDocument(text: "") } },
            // In place rather than through a Task, so the body is current once a flush returns.
            onDocumentChanged: { _, json, _ in
                MainActor.assumeIsolated { document = PageDocument.isBlank(json) ? nil : json }
            },
            onSelectionChanged: { report in
                Task { @MainActor in selection = EditorSelection(report) }
            },
            onFocusChanged: { focused in
                Task { @MainActor in documentHasCaret = focused }
            },
            onLinkTapped: { url in Task { @MainActor in openURL(url) } },
            onImageRequested: { Task { @MainActor in isPickingPhoto = true } },
            onPhotoAdded: { url, data in
                Task { @MainActor in
                    let path = PhotoInsert.store(data, into: assetsURL, pageId: Self.draftPageId, store: store)
                    controller.photoStored(url: url, assetPath: path)
                }
            }
        )
    }

    /// The formatting bar while the body has the keyboard, as on an open page; the chips otherwise.
    @ViewBuilder
    private var footer: some View {
        if isDocumentFocused {
            FormattingToolbar(
                selection: selection,
                controller: controller,
                onInsertImage: { isPickingPhoto = true },
                onEditLink: { isEditingLink = true },
                onDismissKeyboard: { controller.blur() }
            )
            .background(.surfaceSecondary)
            .overlay(alignment: .top) {
                Rectangle().fill(.borderSecondary).frame(height: 1)
            }
            .transition(.move(edge: .bottom).combined(with: .opacity))
        } else {
            chipFooter
        }
    }

    private var chipFooter: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Only before the first word: once there is a sentence, its lines need the room more. At
            // accessibility sizes the sheet has no room for more than its first few words.
            if line.isEmpty && !typeSize.isAccessibilitySize {
                Text("Type a date, !priority, #tag or ~folder, or set them with the buttons below.")
                    .font(.pkUISm)
                    .foregroundStyle(.textTertiary)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 12)
            }

            Rectangle().fill(.borderSecondary).frame(height: 1)

            chipRow
                .padding(.vertical, 12)
        }
        .background(.surfaceElevated)
    }

    private var isDocumentFocused: Bool {
        (isKeyboardVisible || documentHasCaret) && !isLineFocused && !isSubtitleFocused && !isUnderASheet
    }

    // MARK: - When the page is, and how it repeats

    /// What the chips show and Add saves: the hand's pick, else the line's, else the view's own day,
    /// and on a page that repeats the first date its rule allows.
    private var schedule: PageSchedule? {
        let chosen = scheduleIsManual ? pickedSchedule : parsed?.schedule ?? viewsDay
        guard let rrule else { return chosen }

        let from = chosen ?? PageSchedule(start: DayLabel.today())
        let placed = placeOnRepeat(rrule: rrule, scheduledStart: from.start, scheduledEnd: from.end)
        return PageSchedule(start: placed.scheduledStart, end: placed.scheduledEnd)
    }

    /// The view's own day, which a line with no date of its own keeps.
    private var viewsDay: PageSchedule? {
        context.day.map { PageSchedule(start: $0) }
    }

    private var rrule: String? {
        // No date ends the repeat, as it does on an open page.
        let isUndated = scheduleIsManual && pickedSchedule == nil
        guard !isUndated else { return nil }

        return repeatIsManual ? pickedRrule : parsed?.rrule
    }

    /// A date or time picked by hand takes the typed one out of the line, so the line never names a
    /// day the page won't be on. A repeat moved to another day follows it, as a stored one does.
    private func pick(_ new: PageSchedule?) {
        let changesDay = new?.day != schedule?.day
        if let new, let rrule, changesDay {
            let moved = moveRepeat(rrule: rrule, scheduledStart: new.start, scheduledEnd: new.end)
            pickedSchedule = PageSchedule(start: moved.scheduledStart, end: moved.scheduledEnd)
            if moved.rrule != rrule {
                pickedRrule = moved.rrule
                repeatIsManual = true
            }
        } else {
            pickedSchedule = new
        }
        if new == nil { pickedRrule = nil }
        scheduleIsManual = true
        if let rest = parsed?.removingWhen(from: line) { line = rest }
    }

    private func pick(repeat pattern: Repeat?) {
        do {
            pickedRrule = try pattern.map {
                try writeRepeat(pattern: $0, replacing: $0.keepsPattern ? rrule : nil)
            }
            repeatIsManual = true
            // A repeat starts from a day, so No date gives way to the line's, the view's or today.
            if pattern != nil && pickedSchedule == nil { scheduleIsManual = false }
        } catch {
            Self.log.error("couldn't set the new page's repeat: \(FailureText.kind(error), privacy: .public)")
            store.failure = FailureNotice(doing: "make the page repeat", error: error)
        }
    }

    /// The line's days when it named several ("mon/wed/fri"), each at the time the chips show. Empty
    /// once another day or a repeat is picked, which is one page's answer.
    private var series: [PageSchedule] {
        guard let days = parsed?.seriesDays, let schedule, !repeatIsManual, schedule.day == days.first else {
            return []
        }

        return days.map { schedule.moved(toDay: $0) }
    }

    private func open(_ sheet: ChipSheet) {
        subtitleHadFocus = isSubtitleFocused
        isSubtitleFocused = false
        lineKeyboard.giveUp()
        isUnderASheet = true
        self.sheet = sheet
    }

    private func uncover() {
        isUnderASheet = false
        lineKeyboard.takeBack()
        if subtitleHadFocus { isSubtitleFocused = true }
    }

    @ViewBuilder
    private func chipSheet(_ sheet: ChipSheet) -> some View {
        let today = PageSchedule(start: DayLabel.today())
        switch sheet {
        case .date:
            SchedulePageSheet(unsaved: schedule) { pick($0) }
        case .time:
            PageTimeSheet(
                page: .init(id: nil, title: savedTitle, folderId: folderId, status: .open, isRecurring: rrule != nil),
                schedule: schedule ?? today
            ) { pick($0) }
        case .repeats:
            RepeatSheet(unsaved: rrule, start: (schedule ?? today).start) { pick(repeat: $0) }
        }
    }

    private var typedSubtitle: String? {
        let trimmed = subtitle.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    /// The editor's body after the body a `//` in the line gave the page, so neither is lost. Only
    /// a body that fails to parse can't be joined; the editor's is kept then.
    private var writtenBody: String? {
        let note = parsed?.content.map { plainTextToDocument(text: $0) }
        guard let document else { return note }
        guard let note else { return document }

        if let joined = PageDocument.appending(document, to: note) { return joined }
        Self.log.fault("quick add couldn't join the line's note to the body, so the note was left off")
        return document
    }

    private var canSave: Bool { !savedTitle.isEmpty && !isSaving }

    /// A "~folder" the line named that matches none of the reader's, so it is not silently lost.
    private var unmatchedFolder: String? {
        guard let query = parsed?.folderQuery else { return nil }
        let matched = store.fileableFolders.contains {
            $0.name.compare(query, options: .caseInsensitive) == .orderedSame
        }
        return matched ? nil : query
    }

    /// Past this the chips scroll: all of them at the largest text would push the title under the
    /// sheet's buttons and the last chip under the keyboard.
    private static let chipsShareAtLargeText = 0.45

    /// Wrapped, since a sideways scroll nobody can see the end of hides the last chips.
    private var wrappedChips: some View {
        FlowLayout(spacing: 8, lineSpacing: 8) { chips }
            .padding(.horizontal, 20)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var chipRow: some View {
        if typeSize.isAccessibilitySize {
            ViewThatFits(in: .vertical) {
                wrappedChips
                ScrollView { wrappedChips }
            }
            .frame(maxHeight: contentHeight * Self.chipsShareAtLargeText)
            .fixedSize(horizontal: false, vertical: true)
        } else {
            wrappedChips
        }
    }

    /// The desktop's order, so a page is described the same way on both.
    @ViewBuilder
    private var chips: some View {
        if !store.fileableFolders.isEmpty {
            folderMenu
        }
        whenMenu
        if let schedule { timeChip(schedule) }
        repeatChip
        priorityMenu
        tagsMenu
    }

    /// Priority is the one thing about a task usually decided after the words are typed.
    private var priorityMenu: some View {
        Menu {
            Picker(
                "Priority",
                selection: Binding(
                    get: { priority.flatMap { value in PagePriority.allCases.first { $0.value == value }?.stored } ?? 0 },
                    set: { stored in
                        priority = PagePriority(stored: stored)?.value
                        priorityIsManual = true
                    })
            ) {
                PriorityChoices()
            }
            .pickerStyle(.inline)
        } label: {
            ControlChip(
                title: priorityLabel, mark: priorityLevel?.mark ?? "—",
                tint: priority == nil ? nil : priorityLevel?.textColor)
        }
        .accessibilityLabel("Priority: \(priorityLabel)")
    }

    private var priorityLevel: PagePriority? {
        priority.flatMap { value in PagePriority.allCases.first { $0.value == value } }
    }

    private var priorityLabel: String {
        priorityLevel?.name ?? String(localized: "No priority")
    }

    /// The label is the current answer, so the closed row reads as a summary.
    private var whenMenu: some View {
        Menu {
            WhenMenuItems(
                onChoose: { choice in
                    let day = choice.day()
                    pick(schedule?.moved(toDay: day) ?? PageSchedule(start: day))
                },
                onPickDate: { open(.date) },
                onClear: schedule == nil ? nil : { pick(nil) },
                clearNote: rrule == nil ? nil : String(localized: "Also stops the repeat"))
        } label: {
            ControlChip(
                title: whenLabel, systemImage: "calendar",
                tint: schedule == nil ? nil : .textAction)
        }
        .accessibilityLabel("When: \(whenLabel)")
    }

    private var whenLabel: String {
        guard let schedule else { return String(localized: "No date") }

        let coversDays = schedule.end.map { $0.prefix(10) > schedule.day } ?? false
        guard coversDays else { return DayLabel.relative(schedule.day, today: DayLabel.today()) }

        return ScheduleLabel(
            iso: schedule.day, end: schedule.end.map { String($0.prefix(10)) }, tone: .quiet, today: Date()
        ).spokenLabel
    }

    private func timeChip(_ schedule: PageSchedule) -> some View {
        let time = ClockTime.chip(start: schedule.start, end: schedule.end)

        return Button {
            open(.time)
        } label: {
            ControlChip(
                title: time ?? String(localized: "Add time"), systemImage: "clock",
                tint: time == nil ? nil : .textAction)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(time.map { String(localized: "Time: \($0)") } ?? String(localized: "Add time"))
    }

    /// Icon alone until it repeats, as the desktop's chip.
    private var repeatChip: some View {
        Button {
            open(.repeats)
        } label: {
            ControlChip(
                title: repeatLabel?.short, systemImage: "repeat",
                tint: repeatLabel == nil ? nil : .textAction)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Repeat: \(repeatLabel?.full ?? String(localized: "Does not repeat"))")
    }

    /// What the page will repeat as, nil when it won't.
    private var repeatLabel: RepeatLabel? {
        if let rrule { return PikosCore.repeatLabel(rrule: rrule) }
        guard !series.isEmpty else { return nil }

        let pages = String(localized: "\(series.count) pages")
        return RepeatLabel(short: pages, full: pages)
    }

    /// A tag can't be typed in a menu, so a new one is typed in the line, which the hint says.
    private var tagsMenu: some View {
        Menu {
            if tagChoices.isEmpty {
                Text("Type #tag in the line to add one")
            }
            ForEach(tagChoices, id: \.self) { tag in
                Button {
                    toggle(tag: tag)
                } label: {
                    if tags.contains(tag) {
                        Label("#\(tag)", systemImage: "checkmark")
                    } else {
                        Text("#\(tag)")
                    }
                }
            }
        } label: {
            ControlChip(
                title: tagsLabel, systemImage: "number",
                tint: tags.isEmpty ? nil : .textAction)
        }
        .accessibilityLabel("Tags: \(tagsLabel)")
    }

    /// The tags the page will be saved with.
    private var tags: [String] {
        Self.unique((parsed?.tags ?? []).filter { !droppedTags.contains($0) } + manualTags)
    }

    private var tagChoices: [String] { Self.unique(tags + knownTags) }

    private var tagsLabel: String {
        tags.isEmpty ? String(localized: "No tags") : tags.map { "#\($0)" }.joined(separator: " ")
    }

    private func toggle(tag: String) {
        if tags.contains(tag) {
            manualTags.removeAll { $0 == tag }
            droppedTags.insert(tag)
        } else {
            droppedTags.remove(tag)
            manualTags.append(tag)
        }
    }

    private static func unique(_ tags: [String]) -> [String] {
        var seen = Set<String>()
        return tags.filter { seen.insert($0).inserted }
    }

    private var folderMenu: some View {
        Menu {
            Picker("Folder", selection: $folderId) {
                FolderChoices(folders: store.fileableFolders)
            }
        } label: {
            ControlChip(
                title: folderLabel,
                systemImage: folderId == nil ? "tray" : "folder",
                dot: store.fileableFolders.first { $0.id == folderId }.flatMap { Color(hex: $0.color) })
        }
        .accessibilityLabel("Folder: \(folderLabel)")
    }

    private var folderLabel: String {
        store.fileableFolders.first { $0.id == folderId }?.name ?? String(localized: "Inbox")
    }

    /// The title as it will actually be saved: always the parsed title once there is a parse, even
    /// when the date came from the picker, since taking the raw line would file a page called
    /// "#work buy milk" that was also tagged `work`. A line of nothing but markers parses to an
    /// empty title, which leaves Add disabled.
    private var savedTitle: String {
        if let parsed { return parsed.title }
        return line.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Whether the line alone says when the page is and how it repeats, so the workspace can make it
    /// from the line in one write. Once a chip was touched, or the view gave the day, the page is
    /// built from what the chips show instead.
    private var usesParse: Bool {
        guard let parsed, !repeatIsManual, !scheduleIsManual else { return false }
        let takesTheViewsDay = viewsDay != nil && parsed.schedule == nil
        return !takesTheViewsDay
    }

    private func reparse() {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            parsed = nil
            if !priorityIsManual { priority = nil }
            return
        }
        parsed = ParsedLine(line: trimmed, reference: Date())
        applyToControls()
    }

    private func applyToControls() {
        guard let parsed else { return }

        if !priorityIsManual {
            priority = parsed.priority
        }

        if !folderIsManual, let query = parsed.folderQuery,
            let match = store.fileableFolders.first(where: {
                $0.name.compare(query, options: .caseInsensitive) == .orderedSame
            })
        {
            folderId = match.id
            appliedFolderId = match.id
        }
    }

    private func sayNothingWasSaved() {
        if store.errorMessage == nil {
            store.errorMessage = String(localized: "Pikos couldn’t save that page. Try again in a moment.")
        }
    }

    private func save() async {
        guard !savedTitle.isEmpty, !isSaving else { return }
        isSaving = true
        defer { isSaving = false }
        Waiting.started(.quickAdd)
        await controller.flush()

        if usesParse {
            // A folder picked by hand is still honoured: the parser only reports a folder name, and
            // matching it to one is this side's job.
            // The same reference the summary was computed from, not the clock when Add was tapped,
            // or a line typed at 23:59 could land on a different day than the one shown.
            let created = await store.createFromQuickAdd(
                line, reference: parsed?.reference ?? Date(), folderId: folderId,
                subtitle: typedSubtitle, content: writtenBody)
            // The chip overrules the line, as a picked date does: a priority chosen by hand after
            // typing "!high" is the later decision, and "None" is a real one.
            if priorityIsManual, let first = created.first, priority != parsed?.priority {
                await store.setPriority(pageId: first.id, priority: priority)
            }
            let tagsChangedByHand = !manualTags.isEmpty || !droppedTags.isEmpty
            if tagsChangedByHand {
                for page in created {
                    await store.setTags(
                        pageId: page.id,
                        to: Self.unique(page.tags.filter { !droppedTags.contains($0) } + manualTags))
                }
            }
            finish(adding: created)
            return
        }

        let schedules: [PageSchedule?] = series.isEmpty ? [schedule] : series
        let created = await store.createPages(schedules.map(newPage(on:)))
        for (page, schedule) in zip(created, schedules) {
            await addWhatTheChipsSay(to: page, on: schedule)
        }
        finish(adding: created)
    }

    /// Stays open when nothing was saved, so Add can be tried again on the same words and chips.
    private func finish(adding created: [Page]) {
        guard !created.isEmpty else {
            sayNothingWasSaved()
            return
        }

        Waiting.ended(.quickAdd)
        // A generator call rather than `.sensoryFeedback`, whose trigger would be on a dismissing view.
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        FeedbackRecord.note("success", in: .played)
        showWhereAdded(created)
        finish()
    }

    /// Show where a dated page landed: marked in place when the calendar is showing its day, and
    /// otherwise named in a notice whose View opens the calendar there. An all-day page for today
    /// added from Today or Upcoming says nothing, since every line typed there lands on today.
    private func showWhereAdded(_ created: [Page]) {
        guard let first = created.first, let start = first.scheduledStart else { return }

        let calendar = settings.calendar
        let isOnCalendar = route.showsCalendar(on: String(start.prefix(10)), in: layout, calendar: calendar)
        if isOnCalendar {
            route.markedBlock = Route.MarkedBlock(first)
            return
        }

        let today = DayLabel.today(calendar)
        let isListOfToday = store.scope == .today || store.scope == .upcoming
        let isListsOwnDay = isListOfToday && start == today
        if isListsOwnDay { return }

        let when = DayLabel.dayAndTime(start, today: today, calendar: calendar)
        let message =
            created.count == 1
            ? String(localized: "Added for \(when)")
            : String(localized: "Added \(created.count) pages, the first for \(when)")
        store.notice = WorkspaceStore.Notice(
            message,
            action: WorkspaceStore.Notice.Action(title: String(localized: "View")) { [route, layout] in
                route.showOnCalendar(first, in: layout)
            })
    }

    /// The page the chips show, with everything written in the sheet.
    private func newPage(on schedule: PageSchedule?) -> NewPage {
        NewPage(
            title: savedTitle,
            subtitle: typedSubtitle,
            folderId: folderId,
            content: writtenBody,
            tags: tags,
            scheduledStart: schedule?.start,
            scheduledEnd: schedule?.end
        )
    }

    /// The chips a new page has no field for, or "!urgent" would be dropped on any line whose date
    /// was picked by hand.
    private func addWhatTheChipsSay(to page: Page, on schedule: PageSchedule?) async {
        if let priority {
            await store.setPriority(pageId: page.id, priority: priority)
        }
        if let rrule, let schedule {
            await store.startRepeating(pageId: page.id, rrule: rrule, schedule: schedule)
        }
        for minutes in manualReminders {
            await store.addReminder(pageId: page.id, minutesBefore: minutes)
        }
    }

    /// Reminders were resolved against the shape the line had, and the chips may have chosen the
    /// other: an all-day page carries the day-before anchor alone, a timed one carries minutes.
    private var manualReminders: [Int64] {
        guard let leads = parsed?.reminders, !leads.isEmpty, let schedule else { return [] }
        if schedule.isAllDay { return [ParsedLine.dayBeforeMinutes] }
        let minutes = leads.map { $0 == ParsedLine.dayBeforeMinutes ? 1440 : $0 }
        return Array(Set(minutes)).sorted()
    }
}

/// What the parser made of one line, flattened to what the sheet shows: the first page only,
/// since the summary tells the user what their words did.
struct ParsedLine {
    var title: String = ""
    var scheduledStart: String?
    var scheduledEnd: String?
    var tags: [String] = []
    var folderQuery: String?
    var priority: Priority?
    /// The rule the line asked for ("every weekday").
    var rrule: String?
    /// The days a line that named several ("mon/wed/fri") asked for, one page each.
    var seriesDays: [String] = []
    /// Reminder leads in minutes before the start, or the day-before anchor. Empty when none were
    /// asked for or there was no date to anchor them to; the words stay in the title then.
    var reminders: [Int64] = []
    var content: String?

    /// The `minutes_before` value that means "the day before" on an all-day page: the data layer's
    /// sentinel, which the parser hands over for any lead on an all-day page.
    static let dayBeforeMinutes: Int64 = -2

    /// The clock this line was read against, so saving resolves against the same instant as the
    /// summary: "tomorrow" typed at 23:59:58 must not mean two days.
    let reference: Date

    init(line: String, reference: Date) {
        self.reference = reference
        guard
            let result = parseQuickAdd(
                input: line, reference: WorkspaceStore.wallClock(reference))
        else { return }

        switch result {
        case .single(let input):
            apply(input)
        case .recurring(let input, let rrule):
            apply(input)
            self.rrule = rrule
        case .finite(let inputs):
            guard let first = inputs.first else { return }
            apply(first)
            seriesDays = inputs.compactMap { $0.scheduledStart.map { String($0.prefix(10)) } }
        }
    }

    private mutating func apply(_ input: QuickAddInput) {
        title = input.title
        scheduledStart = input.scheduledStart
        scheduledEnd = input.scheduledEnd
        tags = input.tags
        folderQuery = input.folderQuery
        if case .set(let value) = input.priority { priority = value }
        reminders = input.reminderMinutes
        content = input.content
    }

    var schedule: PageSchedule? {
        scheduledStart.map { PageSchedule(start: $0, end: scheduledEnd) }
    }

    private var repeats: Bool { rrule != nil || !seriesDays.isEmpty }

    /// What the line asked to repeat as, in words.
    var repeatLabel: String? {
        if let rrule { return PikosCore.repeatLabel(rrule: rrule).full }
        return seriesDays.isEmpty ? nil : String(localized: "\(seriesDays.count) pages")
    }

    /// `line` with its date and time taken out, for a date the controls hold instead. Nil with no
    /// date, or with a repeat or a reminder, whose words would go with it.
    func removingWhen(from line: String) -> String? {
        guard scheduledStart != nil, !repeats, reminders.isEmpty else { return nil }
        return QuickAddHighlight.removingWhen(from: line, title: title)
    }

    var hasAnything: Bool {
        scheduledStart != nil || !tags.isEmpty || folderQuery != nil || priority != nil
            || repeats || !reminders.isEmpty || content != nil
    }

    /// What the line said that neither the colouring nor a chip below shows.
    var hasExtras: Bool {
        !reminders.isEmpty || content != nil
    }

    var reminderLabel: String? {
        guard !reminders.isEmpty else { return nil }
        let parts = reminders.map { minutes -> String in
            if minutes == Self.dayBeforeMinutes { return "the day before" }
            if minutes == 0 { return "at the time" }
            if minutes % 1440 == 0 {
                let days = minutes / 1440
                return days == 1 ? "1 day before" : "\(days) days before"
            }
            if minutes % 60 == 0 {
                let hours = minutes / 60
                return hours == 1 ? "1 hour before" : "\(hours) hours before"
            }
            return "\(minutes) min before"
        }
        return "Remind " + parts.joined(separator: ", ")
    }
}

/// What the line said that has no control and no colour of its own: a reminder, a note, a folder
/// name that matches none. Also where VoiceOver hears the whole reading, since colour is
/// not read aloud.
private struct ExtrasRow: View {
    let parsed: ParsedLine
    let unmatchedFolder: String?

    var body: some View {
        FlowLayout(spacing: 6, lineSpacing: 6) {
            if let unmatchedFolder {
                Chip(text: String(localized: "No folder called \(unmatchedFolder)"), icon: "folder", tint: .textSecondary)
            }
            if let reminder = parsed.reminderLabel {
                Chip(text: reminder, icon: "bell", tint: .textSecondary)
            }
            if parsed.content != nil {
                Chip(text: String(localized: "Note"), icon: "text.alignleft", tint: .textSecondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityDescription)
    }

    private var accessibilityDescription: String {
        var parts = ["Understood as \(parsed.title.isEmpty ? "no title" : parsed.title)"]
        if let repeats = parsed.repeatLabel { parts.append(repeats) }
        if let start = parsed.scheduledStart { parts.append(SchedulePageSheet.spoken(start)) }
        if let priority = parsed.priority { parts.append("\(name(priority)) priority") }
        parts.append(contentsOf: parsed.tags.map { "tagged \($0)" })
        if let folder = parsed.folderQuery { parts.append("in \(folder)") }
        if let reminder = parsed.reminderLabel { parts.append(reminder) }
        if parsed.content != nil { parts.append("with a note") }
        return parts.joined(separator: ", ")
    }

    private func name(_ priority: Priority) -> String {
        switch priority {
        case .urgent: return "Urgent"
        case .high: return "High"
        case .medium: return "Medium"
        case .low: return "Low"
        }
    }
}

/// A parsed fact, in the desktop's chip.
private struct Chip: View {
    let text: String
    let icon: String?
    let tint: Color

    var body: some View {
        HStack(spacing: 4) {
            if let icon {
                Image(systemName: icon).symbolSize(10, weight: .semibold, beside: .caption)
            }
            Text(text).lineLimit(1)
        }
        .font(.pkUISm)
        .foregroundStyle(tint)
        .padding(.horizontal, 7)
        .padding(.vertical, 4)
        .background(.surfaceInset, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}

/// An override control under the divider: outlined until it holds an answer.
private struct ControlChip: View {
    let title: String?
    var systemImage: String? = nil
    var mark: String? = nil
    var tint: Color? = nil
    var dot: Color? = nil

    var body: some View {
        HStack(spacing: 6) {
            if let dot {
                FolderDot(dot, size: 7, beside: .subheadline)
            } else if let mark {
                Text(mark).fontWeight(.heavy)
            } else if let systemImage {
                Image(systemName: systemImage).symbolSize(13, weight: .medium, beside: .subheadline)
            }
            if let title {
                Text(title).lineLimit(1)
            }
        }
        .font(.pkUI)
        .foregroundStyle(tint ?? .textSecondary)
        .padding(.horizontal, 12)
        .frame(minHeight: 34)
        .background(Capsule().fill(tint == nil && dot == nil ? Color.clear : Color.surfaceHover))
        .overlay(Capsule().strokeBorder(.borderSecondary, lineWidth: 1))
    }
}
