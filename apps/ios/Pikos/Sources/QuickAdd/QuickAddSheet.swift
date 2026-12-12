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
/// a line means the same thing on both. The parse fills in the native controls rather than
/// replacing them, and touching a control wins: once a date is picked by hand, a later keystroke
/// will not move it.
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
    @State private var contentHeight: CGFloat = 0
    @State private var isLineFocused = false
    @FocusState private var isSubtitleFocused: Bool
    @State private var isPickingPhoto = false
    @State private var isEditingLink = false
    @State private var pickedPhoto: PhotosPickerItem?
    @State private var folderId: String?
    @State private var schedule: Schedule = .none
    @State private var date = Date()
    /// How long a timed page runs, when a calendar slot was dragged out to a length.
    @State private var minutes: Int?
    @State private var isSaving = false
    /// Set once the user touches a control, after which the parse stops steering it.
    @State private var scheduleIsManual = false
    @State private var folderIsManual = false
    /// What the parse last wrote into each control. The parse writes to the same controls the user
    /// does and `onChange` cannot tell the two apart: it fires on the next update pass, so a flag
    /// raised around the write is already lowered. Comparing the new value against what the parse
    /// put there does not depend on when the handler runs.
    @State private var appliedSchedule: Schedule = .none
    @State private var appliedDate: Date?
    @State private var appliedFolderId: String?
    @State private var parsed: ParsedLine?
    /// The priority, from the line or from the chip. Manual once the chip has been used.
    @State private var priority: Priority?
    @State private var priorityIsManual = false
    /// A repeat picked from the chip, which overrules one the line asked for, as on the desktop.
    @State private var repeatRule: Repeat?
    @State private var repeatIsManual = false
    /// Tags from the chip, on top of the line's, and the line's tags the chip took off.
    @State private var manualTags: [String] = []
    @State private var droppedTags: Set<String> = []
    @State private var knownTags: [String] = []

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
        self.initialDocument = draft.document ?? plainTextToDocument(text: "")
        self.context = context
        if let prefillDate {
            _date = State(initialValue: prefillDate)
            _minutes = State(initialValue: prefillMinutes)
            _schedule = State(initialValue: .timed)
            _scheduleIsManual = State(initialValue: true)
        } else if let day = context.day.flatMap({ DayLabel.date(from: $0) }) {
            _date = State(initialValue: day)
            _schedule = State(initialValue: .allDay)
            _appliedSchedule = State(initialValue: .allDay)
            _appliedDate = State(initialValue: day)
        }
    }

    private let context: Route.QuickAddContext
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

    /// The view's own day, which a line with no date of its own keeps.
    private var contextDay: Date? {
        context.day.flatMap { DayLabel.date(from: $0) }
    }

    private enum Schedule: String, CaseIterable, Identifiable {
        case none = "No date"
        case allDay = "All day"
        case timed = "At a time"

        var id: String { rawValue }
    }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("New page")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") {
                            isFinished = true
                            dismiss()
                        }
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
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 0) {
            QuickAddField(
                text: $line,
                parsedTitle: parsed?.hasAnything == true ? parsed?.title : nil,
                priority: parsed?.priority,
                focusOnAppear: true,
                onSubmit: { Task { await save() } },
                onFocusChange: { isLineFocused = $0 }
            )
            .onChange(of: line) { _, _ in reparse() }
            .padding(.horizontal, 20)
            .padding(.top, 4)
            .padding(.bottom, 8)

            if let parsed, parsed.hasAnything {
                ExtrasRow(parsed: parsed, unmatchedFolder: unmatchedFolder)
                    .padding(.horizontal, 20)
                    .padding(.bottom, parsed.hasExtras || unmatchedFolder != nil ? 8 : 0)
                    .transition(.opacity)
            }

            TextField("Add a subtitle", text: $subtitle, axis: .vertical)
                .font(.pkBody)
                .foregroundStyle(.textSecondary)
                .lineLimit(1...3)
                .focused($isSubtitleFocused)
                .submitLabel(.next)
                .onSubmit { controller.focus() }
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
        .animation(reduceMotion ? nil : .pkQuick, value: isPickingDate)
        .animation(reduceMotion ? nil : .snappy, value: isDocumentFocused)
        .linkPrompt(isPresented: $isEditingLink, selection: selection, controller: controller)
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
        .onChange(of: schedule) { _, new in
            if new != appliedSchedule { takeScheduleByHand() }
        }
        .onChange(of: date) { _, new in
            if new != appliedDate { takeScheduleByHand() }
        }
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
        isFinished ? .init() : .init(line: line, subtitle: subtitle, document: document)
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

    private func editor(assetsURL: URL) -> some View {
        EditorWebView(
            pageId: Self.draftPageId,
            documentJSON: initialDocument,
            assetRoot: assetsURL,
            controller: controller,
            colorScheme: colorScheme,
            accentColor: Brand.linkHex(dark: colorScheme == .dark),
            bodyTextSize: bodyTextSize,
            // In place rather than through a Task, so the body is current once a flush returns.
            onDocumentChanged: { _, json, _ in
                MainActor.assumeIsolated { document = PageDocument.isBlank(json) ? nil : json }
            },
            onSelectionChanged: { report in
                Task { @MainActor in selection = EditorSelection(report) }
            },
            onLinkTapped: { url in Task { @MainActor in openURL(url) } },
            onImageRequested: { Task { @MainActor in isPickingPhoto = true } }
        )
        .padding(.horizontal, 4)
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

            if isPickingDate && schedule != .none {
                VStack(spacing: 10) {
                    Picker("Schedule", selection: $schedule) {
                        ForEach(Schedule.allCases) { option in
                            Text(option.rawValue).tag(option)
                        }
                    }
                    .pickerStyle(.segmented)
                    DatePicker(
                        "Date",
                        selection: $date,
                        displayedComponents: schedule == .timed ? [.date, .hourAndMinute] : [.date]
                    )
                    .font(.pkBodySm)
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 12)
            }
        }
        .background(.surfaceElevated)
    }

    private var isDocumentFocused: Bool {
        isKeyboardVisible && !isLineFocused && !isSubtitleFocused
    }

    /// A date picked by hand takes the typed one out of the line, so the line never names a day
    /// the page won't be on.
    private func takeScheduleByHand() {
        scheduleIsManual = true
        if let rest = parsed?.removingWhen(from: line) { line = rest }
    }

    private var typedSubtitle: String? {
        let trimmed = subtitle.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    /// The editor's body after `base`, the body a `//` in the line gave the page, so neither is
    /// lost. Only a body that fails to parse can't be joined; the editor's is kept then.
    private func body(after base: String?) -> String? {
        guard let document else { return base }
        guard let base else { return document }

        if let joined = PageDocument.appending(document, to: base) { return joined }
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

    @State private var isPickingDate = false

    /// Past this the chips scroll: five of them at the largest text would push the title under the
    /// sheet's buttons and the last chip under the keyboard.
    private static let chipsShareAtLargeText = 0.45

    /// A sideways scroll nobody can see the end of hides the folder chip, so large text wraps.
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
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) { chips }
                    .padding(.horizontal, 20)
            }
        }
    }

    /// The desktop's order, so a page is described the same way on both.
    @ViewBuilder
    private var chips: some View {
        if !store.fileableFolders.isEmpty {
            folderMenu
        }
        whenMenu
        repeatMenu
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
                    if let day = DayLabel.date(from: choice.day()) { choose(day: day) }
                },
                onPickDate: {
                    if schedule == .none { schedule = .allDay }
                    isPickingDate = true
                },
                onClear: schedule == .none
                    ? nil
                    : {
                        schedule = .none
                        isPickingDate = false
                        // A repeat needs a day to start from.
                        repeatRule = nil
                    })
        } label: {
            ControlChip(
                title: whenLabel, systemImage: "calendar",
                tint: schedule == .none ? nil : .textAction)
        }
        .accessibilityLabel("When: \(whenLabel)")
    }

    /// Move the date to a day, keeping the time of day the page already has.
    private func choose(day: Date) {
        let calendar = Calendar.current
        let time = calendar.dateComponents([.hour, .minute], from: date)
        date =
            calendar.date(
                bySettingHour: time.hour ?? 9, minute: time.minute ?? 0, second: 0, of: day)
            ?? day
        if schedule == .none { schedule = .allDay }
    }

    private var whenLabel: String {
        guard schedule != .none else { return String(localized: "No date") }
        let calendar = Calendar.current
        let day: String
        if calendar.isDateInToday(date) {
            day = String(localized: "Today")
        } else if calendar.isDateInTomorrow(date) {
            day = String(localized: "Tomorrow")
        } else {
            day = date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        }
        guard schedule == .timed else { return day }
        guard let end = manualEnd else { return "\(day), \(ClockTime.string(date))" }
        return "\(day), \(ClockTime.string(date)) – \(ClockTime.string(end))"
    }

    private var manualEnd: Date? {
        guard schedule == .timed, let minutes else { return nil }
        return date.addingTimeInterval(TimeInterval(minutes * 60))
    }

    /// Icon alone until it repeats, as the desktop's chip.
    private var repeatMenu: some View {
        Menu {
            ForEach(repeatPresets, id: \.title) { preset in
                Button {
                    choose(repeat: preset)
                } label: {
                    if isChosen(preset) {
                        Label(preset.title, systemImage: "checkmark")
                    } else {
                        Text(preset.title)
                    }
                }
            }
        } label: {
            ControlChip(
                title: repeatTitle, systemImage: "repeat",
                tint: repeatTitle == nil ? nil : .textAction)
        }
        .accessibilityLabel("Repeat: \(repeatTitle ?? String(localized: "Does not repeat"))")
    }

    private var repeatPresets: [RepeatPreset] {
        RepeatPreset.all(from: RepeatAnchor(schedule == .none ? Date() : date))
    }

    /// What the page will repeat as, nil when it won't: the chip's pick, else the line's.
    private var repeatTitle: String? {
        guard repeatIsManual else { return parsed?.repeats }
        guard let repeatRule else { return nil }
        // A weekly pick is named from the day it was picked on, which a later date can move off.
        return repeatPresets.first { $0.rule == repeatRule }?.title ?? String(localized: "Repeats")
    }

    private func isChosen(_ preset: RepeatPreset) -> Bool {
        repeatIsManual ? preset.rule == repeatRule : preset.rule == nil && parsed?.repeats == nil
    }

    /// A repeat starts from the page's day, so an undated page takes today, as on the desktop.
    private func choose(repeat preset: RepeatPreset) {
        repeatRule = preset.rule
        repeatIsManual = true
        let needsADay = preset.rule != nil && schedule == .none
        if needsADay { choose(day: Date()) }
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

    /// Whether saving goes through the quick-add path, the only one that can produce a recurrence
    /// from the line or a series. A repeat picked from the chip is set after the page is built
    /// instead. A hand-picked date overrules a parsed one, except on a line that also asked for
    /// a recurrence: there is no way to express "this rule but that start", and dropping the rule
    /// is the larger loss. A line naming no date in a view that has one is saved from the picker,
    /// or its silence would undate a page the view had dated.
    private var usesParse: Bool {
        guard let parsed, !repeatIsManual else { return false }
        if parsed.repeats != nil { return true }
        let takesTheViewsDay = contextDay != nil && parsed.scheduledStart == nil && schedule != .none
        return !scheduleIsManual && !takesTheViewsDay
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

        if !scheduleIsManual {
            if let start = parsed.scheduledStart, let at = Self.wallClock(start) {
                date = at
                appliedDate = at
                schedule = start.contains("T") ? .timed : .allDay
            } else if let contextDay {
                date = contextDay
                appliedDate = contextDay
                schedule = .allDay
            } else {
                schedule = .none
            }
            appliedSchedule = schedule
        }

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
            store.errorMessage = String(localized: "Pikos couldn't save that page. Try again in a moment.")
        }
    }

    private func save() async {
        guard !savedTitle.isEmpty, !isSaving else { return }
        isSaving = true
        isFinished = true
        defer { isSaving = false }
        await controller.flush()
        // Felt before the sheet goes, since the page lands in a list the user may not be looking at.
        // A generator call rather than `.sensoryFeedback`, whose trigger would be on a dismissing view.
        UINotificationFeedbackGenerator().notificationOccurred(.success)

        if usesParse {
            // A folder picked by hand is still honoured: the parser only reports a folder name, and
            // matching it to one is this side's job.
            // The same reference the summary was computed from, not the clock when Add was tapped,
            // or a line typed at 23:59 could land on a different day than the one shown.
            let created = await store.createFromQuickAdd(
                line, reference: parsed?.reference ?? Date(), folderId: folderId)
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
            // Every page of a series, as a `//` note reaches every one.
            if typedSubtitle != nil || document != nil {
                for page in created {
                    await store.fillInAdded(
                        page: page, subtitle: typedSubtitle,
                        body: document == nil ? nil : body(after: page.content))
                }
            }
            if created.isEmpty { sayNothingWasSaved() }
            dismiss()
            return
        }

        // The date came from the picker, so the page is built here; the body after "//" becomes the
        // document through the builder the workspace uses.
        let created = await store.createPage(
            NewPage(
                title: savedTitle,
                subtitle: typedSubtitle,
                folderId: folderId,
                content: body(after: parsed?.content.map { plainTextToDocument(text: $0) }),
                tags: tags,
                scheduledStart: manualScheduledStart,
                scheduledEnd: manualEnd.map(Self.storedWallClock)
            ))
        guard let created else {
            sayNothingWasSaved()
            dismiss()
            return
        }
        // Priority is not a field on a new page, so it takes a second write, or "!urgent" is
        // dropped on any line whose date was picked by hand.
        if let priority {
            await store.setPriority(pageId: created.id, priority: priority)
        }
        if let repeatRule {
            await store.setRepeat(pageId: created.id, to: repeatRule)
        }
        // Reminders were resolved against the shape the line had, and the picker may have chosen
        // the other: an all-day page carries the day-before anchor alone, a timed one carries minutes.
        for minutes in manualReminders {
            await store.addReminder(pageId: created.id, minutesBefore: minutes)
        }
        dismiss()
    }

    private var manualReminders: [Int64] {
        guard let leads = parsed?.reminders, !leads.isEmpty, schedule != .none else { return [] }
        if schedule == .allDay { return [ParsedLine.dayBeforeMinutes] }
        let minutes = leads.map { $0 == ParsedLine.dayBeforeMinutes ? 1440 : $0 }
        return Array(Set(minutes)).sorted()
    }

    private var manualScheduledStart: String? {
        guard schedule != .none else { return nil }
        guard schedule == .timed else {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.dateFormat = "yyyy-MM-dd"
            return formatter.string(from: date)
        }
        return Self.storedWallClock(date)
    }

    private static func storedWallClock(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        return formatter.string(from: date)
    }

    /// Read a stored wall-clock string back into a `Date` for the picker, with no timezone
    /// conversion either way. `nonisolated` so the parse helper, which is not main-actor bound,
    /// can use it.
    nonisolated static func wallClock(_ iso: String) -> Date? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = iso.contains("T") ? "yyyy-MM-dd'T'HH:mm:ss" : "yyyy-MM-dd"
        return formatter.date(from: iso)
    }
}

/// What the parser made of one line, flattened to what the sheet shows: the first page only,
/// since the summary tells the user what their words did.
struct ParsedLine {
    var title: String = ""
    var scheduledStart: String?
    var tags: [String] = []
    var folderQuery: String?
    var priority: Priority?
    /// Set when the line produced a rule or a series, with a phrase for it ("every weekday").
    var repeats: String?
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
            repeats = Self.describe(rrule: rrule)
        case .finite(let inputs):
            guard let first = inputs.first else { return }
            apply(first)
            repeats = "\(inputs.count) pages"
        }
    }

    private mutating func apply(_ input: QuickAddInput) {
        title = input.title
        scheduledStart = input.scheduledStart
        tags = input.tags
        folderQuery = input.folderQuery
        if case .set(let value) = input.priority { priority = value }
        reminders = input.reminderMinutes
        content = input.content
    }

    /// `line` with its date and time taken out, for a date the controls hold instead. Nil with no
    /// date, or with a repeat or a reminder, whose words would go with it.
    func removingWhen(from line: String) -> String? {
        guard scheduledStart != nil, repeats == nil, reminders.isEmpty else { return nil }
        return QuickAddHighlight.removingWhen(from: line, title: title)
    }

    var hasAnything: Bool {
        scheduledStart != nil || !tags.isEmpty || folderQuery != nil || priority != nil
            || repeats != nil || !reminders.isEmpty || content != nil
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

    /// A rule in words. Deliberately shallow — the point is to confirm that
    /// *something* recurring was understood, not to render RFC 5545.
    private static func describe(rrule: String) -> String {
        let fields = rrule.split(separator: ";").reduce(into: [String: String]()) { map, field in
            let parts = field.split(separator: "=", maxSplits: 1)
            if parts.count == 2 { map[String(parts[0])] = String(parts[1]) }
        }
        let every = fields["INTERVAL"].flatMap(Int.init).map { $0 > 1 ? "every \($0) " : "" } ?? ""
        let unit: String
        switch fields["FREQ"] {
        case "DAILY": unit = "day"
        case "WEEKLY": unit = "week"
        case "MONTHLY": unit = "month"
        case "YEARLY": unit = "year"
        default: unit = "repeat"
        }
        var phrase = every.isEmpty ? "every \(unit)" : "\(every)\(unit)s"
        if let days = fields["BYDAY"] {
            phrase += " on \(days.replacingOccurrences(of: ",", with: ", "))"
        }
        if let count = fields["COUNT"] {
            phrase += ", \(count) times"
        } else if fields["UNTIL"] != nil {
            phrase += ", until a date"
        }
        return phrase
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
        if let repeats = parsed.repeats { parts.append(repeats) }
        if let start = parsed.scheduledStart { parts.append(friendly(start)) }
        if let priority = parsed.priority { parts.append("\(name(priority)) priority") }
        parts.append(contentsOf: parsed.tags.map { "tagged \($0)" })
        if let folder = parsed.folderQuery { parts.append("in \(folder)") }
        if let reminder = parsed.reminderLabel { parts.append(reminder) }
        if parsed.content != nil { parts.append("with a note") }
        return parts.joined(separator: ", ")
    }

    private func friendly(_ iso: String) -> String {
        guard let date = QuickAddSheet.wallClock(iso) else { return iso }
        let calendar = Calendar.current
        let day =
            calendar.isDateInToday(date)
            ? String(localized: "Today")
            : calendar.isDateInTomorrow(date)
                ? String(localized: "Tomorrow")
                : date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
        guard iso.contains("T") else { return day }
        return "\(day), \(ClockTime.string(date))"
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
