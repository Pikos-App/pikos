import PikosCore
import PikosSupport
import SwiftUI

/// When in its day a page is: that day's calendar in a drawer, with the page on it.
///
/// Tap an hour to put the page there, hold the page to carry it, or hold empty grid and draw out a
/// length. The typed line takes what a finger can't land on, like 9:05, and is how VoiceOver sets
/// a time. Like the When sheet, nothing asks to be confirmed: what is shown is handed back as the
/// drawer closes, and a stored page that repeats is asked This date or All dates then.
struct PageTimeSheet: View {
    /// The page as its block is drawn. One still being written in Quick Add has no id.
    struct Subject {
        let id: String?
        let title: String
        let folderId: String?
        let status: PageStatus
        let isRecurring: Bool
    }

    let page: Subject
    let opened: PageSchedule
    let onChange: (PageSchedule) -> Void

    @Environment(WorkspaceStore.self) private var store
    @Environment(SettingsStore.self) private var settings
    @Environment(\.dismiss) private var dismiss
    @Environment(\.displayScale) private var displayScale
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var start: String
    @State private var end: String?
    @State private var entries: [CalendarEntry] = []
    /// The day's other pages couldn't be read. The page can still be given a time.
    @State private var isUnread = false
    @State private var typed = ""
    @State private var isUnderstood = false
    /// Nil once a touch has set the time, which typing must not then undo.
    @State private var beforeTyping: PageSchedule?
    @State private var hold: Hold?

    /// What a held finger is doing, and the schedule to put back if the hold is cancelled.
    private struct Hold {
        let carriesPage: Bool
        let before: PageSchedule
    }

    /// A block on this day, the page's own among them.
    private struct Block: Identifiable {
        let id: String
        let createdAt: String
        let title: String
        let start: String
        let end: String?
        let folderId: String?
        let status: PageStatus
        let isRecurring: Bool
    }

    private static let gutterWidth: CGFloat = 52
    private static let topInset: CGFloat = 8
    private static let hourLabelClearance: CGFloat = 12
    private static let emptyDayOpeningHour = 8
    private static let ownBlock = "page"

    init(page: Subject, schedule: PageSchedule, onChange: @escaping (PageSchedule) -> Void) {
        self.page = page
        self.opened = schedule
        self.onChange = onChange
        _start = State(initialValue: schedule.start)
        _end = State(initialValue: schedule.end)
    }

    init(page: PageFacts, onChange: @escaping (PageSchedule) -> Void) {
        self.init(
            page: Subject(
                id: page.id, title: page.title, folderId: page.folderId, status: page.pageStatus,
                isRecurring: page.isRecurring),
            schedule: PageSchedule(start: page.scheduledStart ?? DayLabel.today(), end: page.scheduledEnd),
            onChange: onChange)
    }

    private var schedule: PageSchedule { PageSchedule(start: start, end: end) }
    private var day: String { schedule.day }
    private var isTimed: Bool { !CalendarGeometry.isAllDay(start) }
    private var startMinute: Int? { CalendarGeometry.minutesIntoDay(start) }
    private var metrics: CalendarGeometry.Metrics {
        CalendarGeometry.Metrics(hourHeight: settings.calendarDensity.hourHeight)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 10) {
                    typedLine
                    if isTimed && !noteTakesTheLengthsRoom { lengths }
                    if isUnread { unreadNote }
                }
                // The hours give way, not these: squeezed, the field's words spill over the title.
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 20)
                .padding(.bottom, 12)
                Rectangle().fill(.borderSecondary).frame(height: 1 / displayScale)
                dayGrid
            }
            .background(.surfaceElevated)
            .navigationTitle(DayLabel.relative(day, today: DayLabel.today()))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .keyboardShortcut(.cancelAction)
                }
            }
        }
        .task(id: store.dataVersion) { await loadDay() }
        .onDisappear {
            let hasChanged = schedule != opened
            if hasChanged { onChange(schedule) }
        }
        .sensoryFeedback(.selection, trigger: start) { _, _ in hold != nil }
        .sensoryFeedback(.selection, trigger: end) { _, _ in hold != nil }
        .presentationDetents([.fraction(0.8), .large])
        .presentationContentInteraction(.scrolls)
        .presentationDragIndicator(.visible)
        .presentationBackground(.surfaceElevated)
    }

    private func loadDay() async {
        let loaded = await store.calendarRange(from: day, to: day)
        isUnread = loaded == nil
        if let loaded { entries = loaded }
    }

    /// At the largest text both would push the hours off the sheet, and the line still takes a length.
    private var noteTakesTheLengthsRoom: Bool { isUnread && typeSize.isAccessibilitySize }

    private var unreadNote: some View {
        let layout =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: 8))

        return layout {
            Text("Couldn’t load the day’s other pages")
                .foregroundStyle(.textSecondary)
            Button {
                Task { await loadDay() }
            } label: {
                Text("Try again").touchTargetLabel()
            }
            .touchTargetControl()
            .buttonStyle(.borderless)
            .foregroundStyle(.textAction)
        }
        .font(.pkUISm)
    }

    // MARK: - Typing a time

    private var typedLine: some View {
        let layout =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))

        return VStack(alignment: .leading, spacing: 6) {
            layout {
                TypedLineField(label: "Type a time", prompt: "9:05 or 3pm for 45m", text: $typed)
                    .onSubmit { if isUnderstood { dismiss() } }
                    .onChange(of: typed) { previous, text in readTyped(text, after: previous) }
                Button(action: makeAllDay) {
                    Pill(title: String(localized: "All day"), isOn: !isTimed)
                        .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isTimed ? [] : .isSelected)
            }
            if isUnderstood, let time = ClockTime.chip(start: start, end: end) {
                Label(time, systemImage: "checkmark")
                    .font(.pkUISm)
                    .foregroundStyle(.textAction)
            } else if !typed.trimmingCharacters(in: .whitespaces).isEmpty {
                Text("No time in that yet")
                    .font(.pkUISm)
                    .foregroundStyle(.textTertiary)
            }
        }
    }

    /// Each keystroke is read against the schedule from before the typing, so half-typed text leaves
    /// nothing behind.
    private func readTyped(_ text: String, after previous: String) {
        if previous.isEmpty { beforeTyping = schedule }
        guard let before = beforeTyping else {
            isUnderstood = false
            return
        }

        let read = TimeOfDayEdit.typed(text, start: before.start, end: before.end)
        isUnderstood = read != nil
        start = read?.start ?? before.start
        end = read.map(\.end) ?? before.end
    }

    private func stopTyping() {
        beforeTyping = nil
        typed = ""
    }

    private func makeAllDay() {
        end = end.flatMap { ScheduleShift.ending(start: day, end: nil, onDay: String($0.prefix(10))) }
        start = day
        dismiss()
    }

    // MARK: - Length

    private var lengths: some View {
        let startDate = StorageTimestamp.wallClock(start) ?? Date()
        return DurationPills(
            start: startDate,
            hasEnd: Binding(get: { end != nil }, set: { if !$0 { setEnd(nil) } }),
            end: Binding(
                get: { end.flatMap { StorageTimestamp.wallClock($0) } ?? startDate },
                set: { setEnd(WallClockDay.instant(from: $0)) }))
    }

    private func setEnd(_ new: String?) {
        stopTyping()
        end = new
    }

    // MARK: - The day

    private var dayGrid: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical) {
                HStack(alignment: .top, spacing: 0) {
                    hourGutter
                    GeometryReader { geometry in
                        column(width: geometry.size.width)
                    }
                    .frame(height: metrics.dayHeight)
                }
                .padding(.top, Self.topInset)
                .padding(.trailing, 12)
            }
            .modifier(
                OpensAtHour(
                    remembered: nil, opening: openingHour, proxy: proxy,
                    offset: { hour in
                        max(0, metrics.y(atMinute: Double(hour * 60)) - Self.hourLabelClearance) + Self.topInset
                    }))
            .onChange(of: typed) { _, _ in
                guard isUnderstood else { return }

                withAnimation(reduceMotion ? nil : .pkQuick) {
                    proxy.scrollTo(CalendarGrid.hourAnchor(openingHour), anchor: .top)
                }
            }
        }
        // Fixed hour rows, as on the calendar's grid.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private var openingHour: Int {
        startMinute.map { max(0, $0 / 60 - 1) } ?? Self.emptyDayOpeningHour
    }

    private var hourGutter: some View {
        ZStack(alignment: .topTrailing) {
            ForEach(1..<24, id: \.self) { hour in
                Text(ClockTime.hourLabel(hour))
                    .font(.pkUISm)
                    .monospacedDigit()
                    .foregroundStyle(.textTertiary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .offset(y: metrics.y(atMinute: Double(hour * 60)) - 7)
            }
        }
        .frame(width: Self.gutterWidth - 8, height: metrics.dayHeight, alignment: .topTrailing)
        .padding(.trailing, 8)
        .accessibilityHidden(true)
    }

    private var hourLines: some View {
        ZStack(alignment: .topLeading) {
            ForEach(1..<24, id: \.self) { hour in
                Rectangle()
                    .fill(.borderSecondary)
                    .frame(height: 1 / displayScale)
                    .offset(y: metrics.y(atMinute: Double(hour * 60)))
            }
            // Placed by padding, not offset: scrolling to a view goes by its layout frame.
            ForEach(0..<24, id: \.self) { hour in
                Color.clear
                    .frame(width: 1, height: 1)
                    .padding(.top, max(0, metrics.y(atMinute: Double(hour * 60)) - Self.hourLabelClearance))
                    .id(CalendarGrid.hourAnchor(hour))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityHidden(true)
    }

    private func column(width: CGFloat) -> some View {
        let placed = placedBlocks(width: width)
        let ownFrame = placed.first { $0.block.id == Self.ownBlock }?.touchFrame

        return ZStack(alignment: .topLeading) {
            hourLines
            ForEach(placed, id: \.block.id) { item in
                block(item.block, frame: item.frame)
            }
        }
        .frame(width: width, height: metrics.dayHeight, alignment: .topLeading)
        // For touch alone: a shape for every kind makes VoiceOver outline the page's block as the whole day.
        .contentShape(.interaction, Rectangle())
        .onTapGesture { point in
            let isOnPage = ownFrame?.contains(point) ?? false
            if !isOnPage { place(at: CalendarGeometry.slotMinute(atY: point.y, metrics: metrics, slotMinutes: 15)) }
        }
        // One hold for the whole column: on the block itself it would follow the block it moves.
        .modifier(
            HoldToDraw(
                minimumDuration: 0.25,
                onChange: { from, now in follow(from: from, to: now, ownFrame: ownFrame) },
                onEnd: { from, now in
                    follow(from: from, to: now, ownFrame: ownFrame)
                    hold = nil
                },
                onCancel: {
                    if let hold {
                        start = hold.before.start
                        end = hold.before.end
                    }
                    hold = nil
                }))
    }

    @ViewBuilder
    private func block(_ block: Block, frame: CGRect) -> some View {
        let isOwn = block.id == Self.ownBlock
        let time = CalendarPalette.timeLabel(start: block.start, end: block.end) ?? ""
        let title = block.title.isEmpty ? String(localized: "Untitled") : block.title
        let drawn = CalendarBlockView(
            title: block.title, time: time,
            tint: CalendarPalette.tint(
                folderId: block.folderId, colors: CalendarPalette.folderColors(store.folders)),
            status: block.status, height: frame.height, showsCheckbox: false, isRecurring: block.isRecurring
        )
        .overlay {
            if isOwn {
                RoundedRectangle(cornerRadius: 4, style: .continuous)
                    .strokeBorder(.interactivePrimary, lineWidth: 1.5)
            }
        }
        .frame(width: frame.width, height: frame.height)
        .contentShape(.accessibility, Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityValue(time)

        if isOwn {
            drawn
                .accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: nudge(by: 15)
                    case .decrement: nudge(by: -15)
                    @unknown default: break
                    }
                }
                .accessibilityIdentifier("Page on its day")
                .offset(x: frame.minX, y: frame.minY)
                .zIndex(1)
        } else {
            drawn.offset(x: frame.minX, y: frame.minY)
        }
    }

    private var blocks: [Block] {
        var blocks = entries
            .filter { $0.pageId != page.id && !CalendarGeometry.isAllDay($0.scheduledStart) }
            .map {
                Block(
                    id: $0.key, createdAt: $0.createdAt, title: $0.title, start: $0.scheduledStart,
                    end: $0.scheduledEnd, folderId: $0.folderId, status: $0.pageStatus,
                    isRecurring: $0.isRecurring)
            }
        if isTimed {
            blocks.append(
                Block(
                    id: Self.ownBlock, createdAt: "", title: page.title, start: start, end: end,
                    folderId: page.folderId, status: page.status, isRecurring: page.isRecurring))
        }
        return blocks
    }

    private func placedBlocks(width: CGFloat) -> [(block: Block, frame: CGRect, touchFrame: CGRect)] {
        let blocks = blocks
        let placed = CalendarGeometry.layOut(
            blocks.map {
                LayoutPage(id: $0.id, createdAt: $0.createdAt, scheduledStart: $0.start, scheduledEnd: $0.end)
            },
            on: day, columnWidth: width, metrics: metrics)

        return placed.compactMap { item in
            guard let block = blocks.first(where: { $0.id == item.id }) else { return nil }

            let frame = CGRect(
                x: item.frame.minX + 1.5, y: item.frame.minY,
                width: max(item.frame.width - 3, 1), height: item.frame.height)
            let touchFrame = CGRect(
                x: frame.minX, y: frame.minY - item.touchReach,
                width: frame.width, height: frame.height + item.touchReach)
            return (block, frame, touchFrame)
        }
    }

    // MARK: - Moving the page

    private func place(at minute: Int) {
        stopTyping()
        setPlaced(at: minute, from: schedule)
    }

    private func setPlaced(at minute: Int, from before: PageSchedule) {
        let placed = TimeOfDayEdit.placed(at: minute, start: before.start, end: before.end)
        start = placed.start
        end = placed.end
    }

    private func nudge(by minutes: Int) {
        guard let startMinute else { return }

        place(at: min(max(0, startMinute + minutes), 24 * 60 - 15))
    }

    private func follow(from: CGPoint, to now: CGPoint, ownFrame: CGRect?) {
        let hold =
            hold
            ?? Hold(carriesPage: ownFrame?.contains(from) ?? false, before: schedule)
        self.hold = hold
        stopTyping()

        if hold.carriesPage {
            carry(hold.before, by: now.y - from.y)
        } else {
            draw(hold.before, from: from, to: now)
        }
    }

    private func carry(_ before: PageSchedule, by distance: CGFloat) {
        guard let held = CalendarGeometry.minutesIntoDay(before.start) else { return }

        let minute = TimeOfDayEdit.carried(from: held, by: distance, hourHeight: metrics.hourHeight)
        setPlaced(at: minute, from: before)
    }

    /// Let go inside the quarter hour that was pressed, a hold is a tap and the page keeps its length.
    private func draw(_ before: PageSchedule, from: CGPoint, to now: CGPoint) {
        let pressed = CalendarGeometry.slotMinute(atY: from.y, metrics: metrics, slotMinutes: 15)
        let drawn = CalendarGeometry.stretched(from: pressed, toY: now.y, metrics: metrics)
        let isPlainPress = drawn.start == pressed && drawn.end == pressed + 15

        if isPlainPress {
            setPlaced(at: pressed, from: before)
        } else {
            start = CalendarGeometry.wallClock(day: day, minute: drawn.start)
            end = CalendarGeometry.wallClock(day: day, minute: drawn.end)
        }
    }
}
