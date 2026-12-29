import PikosCore
import PikosSupport
import SwiftUI

/// The week pane.
/// Owns one question, which days are on screen, and asks the workspace for what to draw.
struct CalendarScreen: View {
    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(SettingsStore.self) private var settings
    @Environment(\.shellLayout) private var layout

    @State private var entries: [CalendarEntry] = []
    private enum ReadState {
        case reading
        case read
        case failed
    }

    /// `reading` until the first range has arrived. Only that first wait shows a spinner; later ones
    /// keep the grid up while the next range loads, so paging does not flash blank.
    @State private var readState = ReadState.reading
    /// Bumped by Try again.
    @State private var attempts = 0
    @State private var now = WallClockDay.instant(from: Date())
    @State private var isHoldingBlock = false
    @State private var isJumping = false
    @State private var steppedForward = true
    @State private var nowPing: UUID?
    /// True while Day was reached by tapping a day in Month, so the header offers the way back.
    @State private var cameFromMonth = false
    /// What the week strip's dots are drawn from: the week around the day on screen, fetched only
    /// in day view. Nil when it couldn't be read.
    @State private var weekEntries: [CalendarEntry]? = []

    /// The days `entries` were read for.
    @State private var shownRange: [String] = []
    /// A dropped block is already where the finger left it, so it doesn't travel there again.
    @State private var hasJustDropped = false

    @State private var pinch: CalendarPinch?
    @State private var zoom = PinchZoom()
    /// Goes back to false when iOS takes a pinch away, which ends no gesture.
    @GestureState private var isPinching = false
    /// The layer the calendar is on. A pinch brings in the next, which then stays: building the grid again
    /// in its place would show.
    @State private var layerID = 0

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme

    /// Moves the current-time line without a timer: a calendar left open is mostly in the
    /// background, so the clock is re-read on return to the foreground, where a ticking timer
    /// would spend battery all day to fix a line nobody sees.
    @Environment(\.scenePhase) private var scenePhase

    private var anchor: Date {
        get { route.calendarAnchor }
        nonmutating set { route.calendarAnchor = newValue }
    }

    private var span: CalendarSpan? {
        get { route.calendarSpan }
        nonmutating set { route.calendarSpan = newValue }
    }

    private var effectiveSpan: CalendarSpan { .shown(span, in: layout, fitsWeek: route.calendarFitsWeek) }

    /// The reader's calendar with their week-start preference applied. All date arithmetic here
    /// goes through it: `Calendar.current` ignores the setting, so the grid and the setting
    /// disagreed on the first weekday.
    private var calendar: Calendar { settings.calendar }

    private var days: [Date] { effectiveSpan.days(anchoredOn: anchor, calendar: calendar) }
    private var dayStrings: [String] { dayStrings(of: shown) }

    private var shown: AnchoredSpan { AnchoredSpan(span: effectiveSpan, anchor: anchor) }

    private func dayStrings(of shown: AnchoredSpan) -> [String] {
        shown.span.days(anchoredOn: shown.anchor, calendar: calendar).map(WallClockDay.string(from:))
    }

    private struct Layer: Identifiable {
        let id: Int
        let shown: AnchoredSpan
    }

    /// What is drawn: the calendar, and the span a pinch is coming from or going to. Going anywhere else
    /// mid-pinch leaves the pinch behind.
    private var layers: [Layer] {
        guard let pinch, shown == (pinch.hasLanded ? pinch.to : pinch.from) else {
            return [Layer(id: layerID, shown: shown)]
        }

        let first = pinch.hasLanded ? layerID - 1 : layerID
        return [Layer(id: first, shown: pinch.from), Layer(id: first + 1, shown: pinch.to)]
    }

    /// The first and last day drawn, across both spans while a pinch is between them.
    private var drawnRange: [String] {
        let drawn = layers.flatMap { dayStrings(of: $0.shown) }
        return [drawn.min() ?? "", drawn.max() ?? ""]
    }

    /// The week the strip shows, in day view. Empty in other spans, where the header does the job.
    private var stripDayStrings: [String] {
        layers.first { $0.shown.span == .day }.map { stripDayStrings(around: $0.shown.anchor) } ?? []
    }

    private func stripDayStrings(around anchor: Date) -> [String] {
        CalendarSpan.week.days(anchoredOn: anchor, calendar: calendar).map(WallClockDay.string(from:))
    }

    private var reloadKey: String {
        drawnRange.joined(separator: ",") + "|" + (stripDayStrings.first ?? "") + "#\(store.dataVersion).\(attempts)"
    }

    /// Held still through a pinch, whose own animation this would replace.
    private var turnKey: String? {
        pinch.map { dayStrings(of: $0.from).first } ?? dayStrings.first
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            ZStack(alignment: .top) {
                calendarBody
                if isJumping { jumpLayer }
            }
        }
        // The grid's gutter, columns and hour rows are fixed geometry: past this size the hour labels
        // broke a letter to a line and the week strip's dates became ellipses.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .animation(reduceMotion ? .easeInOut(duration: 0.15) : .pkQuick, value: turnKey)
        // The swipe below is a gesture VoiceOver does not pass through; these put the same two
        // moves on the rotor.
        .accessibilityAction(named: "Next \(stepName)") { step(by: 1) }
        .accessibilityAction(named: "Previous \(stepName)") { step(by: -1) }
        // Contained, or a swipe that starts on a block stops at the grid's own scroll view.
        .accessibilityElement(children: .contain)
        .accessibilityScrollAction { edge in
            switch edge {
            case .leading: step(by: 1)
            case .trailing: step(by: -1)
            default: break
            }
        }
        // A horizontal swipe pages the range; a vertical one still scrolls the hours, because
        // the grid's scroll view fails a mostly sideways pan and this one ignores a mostly
        // vertical one.
        .simultaneousGesture(
            DragGesture(minimumDistance: 24)
                .onEnded { value in
                    let dx = value.translation.width
                    let dy = value.translation.height
                    guard !isJumping, !zoom.hasJustPinched, abs(dx) > 60, abs(dx) > abs(dy) * 1.5 else { return }
                    step(by: dx < 0 ? 1 : -1)
                },
            including: isHoldingBlock ? .subviews : .all
        )
        .onGeometryChange(for: Bool.self) { geometry in
            geometry.size.width >= CalendarSpan.readableWeekWidth
        } action: { fitsWeek in
            route.calendarFitsWeek = fitsWeek
        }
        .background(.surfacePrimary)
        .animation(reduceMotion ? nil : .pkQuick, value: isJumping)
        .onChange(of: route.weekFocus) { _, focus in
            guard let focus else { return }
            steppedForward = focus > anchor
            anchor = focus
            route.weekFocus = nil
        }
        // The desktop's 1.6 seconds.
        .task(id: route.markedBlock) {
            guard let marked = route.markedBlock else { return }

            try? await Task.sleep(for: .seconds(1.6))
            guard !Task.isCancelled, route.markedBlock == marked else { return }

            route.markedBlock = nil
        }
        // Taken away once it has played, or turning back to this week would play it again.
        .task(id: nowPing) {
            guard let ping = nowPing else { return }

            try? await Task.sleep(for: .seconds(1))
            if nowPing == ping { nowPing = nil }
        }
        // Keyed on the range and the workspace version: the range cancels the query for the week
        // being left rather than racing it, and the version refreshes a page completed in the
        // editor, since the calendar's data is not `store.pages`.
        .task(id: reloadKey) {
            now = WallClockDay.instant(from: Date())
            let range = drawnRange
            let loaded = await store.calendarRange(from: range.first ?? "", to: range.last ?? "")
            guard !Task.isCancelled else { return }

            if let loaded {
                show(loaded, for: range)
                readState = .read
            } else {
                let isNewRange = range != shownRange
                if isNewRange {
                    readState = .failed
                    weekEntries = nil
                }
                return
            }

            // The strip's week loads after the day: the day is what the reader waits for.
            if let first = stripDayStrings.first, let last = stripDayStrings.last {
                weekEntries = await store.calendarRange(from: first, to: last)
            } else {
                weekEntries = []
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { now = WallClockDay.instant(from: Date()) }
        }
        .onChange(of: route.pane) { _, pane in
            if pane == .week { now = WallClockDay.instant(from: Date()) }
        }
        #if DEBUG
            .onAppear {
                if let requested = ProcessInfo.processInfo.environment["PIKOS_DEMO_SPAN"] {
                    span = CalendarSpan(rawValue: requested)
                }
            }
        #endif
    }

    /// Over the calendar rather than above it, the way the view switcher drops over the list, so
    /// opening it does not shove the days down.
    private var jumpLayer: some View {
        GeometryReader { geometry in
            ZStack(alignment: .top) {
                Color.black.opacity(colorScheme == .dark ? 0.5 : 0.16)
                    .ignoresSafeArea(edges: .bottom)
                    .onTapGesture { isJumping = false }
                    .accessibilityHidden(true)
                // Scrolls where the month is taller than the pane, as on a phone on its side.
                ViewThatFits(in: .vertical) {
                    jumpPanel
                    ScrollView { jumpPanel }
                }
                .frame(maxHeight: geometry.size.height - ShellBar.clearance)
                .fixedSize(horizontal: false, vertical: true)
                .background(.surfaceElevated)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .strokeBorder(.borderSecondary, lineWidth: 1))
                .shadow(color: .black.opacity(0.14), radius: 24, y: 10)
                .padding(.horizontal, 10)
                .padding(.top, 6)
                .accessibilityElement(children: .contain)
                .accessibilityAddTraits(.isModal)
                .accessibilityAction(.escape) { isJumping = false }
            }
        }
        .transition(.opacity)
    }

    private var calendarBody: some View {
        ZStack {
            ForEach(layers) { layer in
                calendarLayer(layer)
                    .modifier(PinchedLayer(pinch: pinch, shown: layer.shown, zoom: zoom))
                    .accessibilityHidden(layer.id != layerID)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .scrollDisabled(pinch != nil)
        .clipShape(CalendarBounds())
        .onGeometryChange(for: CGSize.self) { $0.size } action: { zoom.size = $0 }
        .simultaneousGesture(pinchGesture)
        .onChange(of: isPinching) { _, isPinching in
            if !isPinching, let pinch, !pinch.isSettling { goBack(from: pinch) }
        }
    }

    private func calendarLayer(_ layer: Layer) -> some View {
        let dayStrings = dayStrings(of: layer.shown)
        return VStack(spacing: 0) {
            if layer.shown.span == .day {
                WeekStrip(
                    days: stripDayStrings(around: layer.shown.anchor),
                    selected: dayStrings.first ?? "",
                    today: WallClockDay.string(from: Date()),
                    bars: weekBars
                ) { day in
                    guard let chosen = DayLabel.date(from: day, in: calendar) else { return }
                    steppedForward = chosen > anchor
                    anchor = chosen
                }
            }
            if readState == .reading {
                ProgressView()
                    .appearsLate()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if readState == .failed {
                UnreadState(String(localized: "Couldn’t load the calendar")) { attempts += 1 }
            } else if layer.shown.span == .month {
                MonthGrid(
                    days: dayStrings,
                    month: String(WallClockDay.string(from: layer.shown.anchor).prefix(7)),
                    selected: WallClockDay.string(from: layer.shown.anchor),
                    today: WallClockDay.string(from: Date()),
                    entries: entries,
                    folderColors: folderColors,
                    calendar: calendar,
                    onPlaced: { zoom.weeks = $0 }
                ) { day in
                    guard !zoom.hasJustPinched, let chosen = DayLabel.date(from: day, in: calendar) else { return }
                    steppedForward = chosen > anchor
                    anchor = chosen
                    span = .day
                    cameFromMonth = true
                }
                .id(dayStrings.first ?? "")
                .transition(
                    reduceMotion ? .opacity : .push(from: steppedForward ? .trailing : .leading))
            } else {
                CalendarGrid(
                    days: dayStrings,
                    entries: entries,
                    now: now,
                    nowPing: nowPing,
                    hourHeightBase: settings.calendarDensity.hourHeight,
                    folderColors: folderColors,
                    actions: route.pageActionsBinding,
                    isHoldingBlock: $isHoldingBlock,
                    onOpen: openPage,
                    onCreate: { day, minute, minutes in create(on: day, at: minute, minutes: minutes) },
                    onDrop: { page, day, minute in drop(page, on: day, at: minute) },
                    onDropAllDay: { page, day in dropAllDay(page, on: day) },
                    midnight: pinch.flatMap { layer.shown == $0.to ? $0.midnight : nil },
                    onMidnightMoved: { zoom.midnights[layer.id] = $0 }
                )
                .contentMargins(.bottom, ShellBar.clearance, for: .scrollContent)
                // A new identity per range lets the grid slide rather than redraw in place. A
                // dissolve under Reduce Motion.
                .id(dayStrings.first ?? "")
                .transition(
                    reduceMotion ? .opacity : .push(from: steppedForward ? .trailing : .leading))
            }
        }
    }

    // MARK: - Pinching between spans

    private var pinchGesture: some Gesture {
        MagnifyGesture()
            .updating($isPinching) { _, isPinching, _ in isPinching = true }
            .onChanged(follow)
            .onEnded { value in
                follow(value)
                letGo(value)
            }
    }

    private func follow(_ value: MagnifyGesture.Value) {
        let travel = CalendarPinch.travel(value.magnification)
        guard !isHoldingBlock, !isJumping, abs(travel) > CalendarPinch.slack else { return }

        zoom.lastMoved = Date()
        if reduceMotion { return }

        if pinch?.isSettling == true { clearPinch() }
        if pinch == nil {
            guard let started = pinchStarting(value) else { return }
            zoom.progress = 0
            pinch = started
            FeedbackRecord.note("zoom", in: .moved)
        }
        if let pinch { zoom.progress = pinch.progress(at: value.magnification) }
    }

    private func pinchStarting(_ value: MagnifyGesture.Value) -> CalendarPinch? {
        let toFewerDays = value.magnification > 1
        let finger = value.startLocation
        guard
            let next = effectiveSpan.pinched(in: CalendarSpan.offered(in: layout), toFewerDays: toFewerDays),
            let day = zoom.day(at: finger, in: effectiveSpan, days: dayStrings),
            let date = DayLabel.date(from: day, in: calendar)
        else { return nil }

        let to = AnchoredSpan(
            span: next, anchor: next.anchor(placing: date, at: zoom.fractionAcross(finger), calendar: calendar))
        return CalendarPinch(
            from: shown, to: to, toDays: dayStrings(of: to), toFewerDays: toFewerDays, day: day, finger: finger,
            midnight: effectiveSpan == .month ? nil : zoom.midnights[layerID])
    }

    private func letGo(_ value: MagnifyGesture.Value) {
        if reduceMotion {
            guard zoom.hasJustPinched, let plain = pinchStarting(value),
                CalendarPinch.lands(value, toFewerDays: plain.toFewerDays)
            else { return }

            show(plain.to)
            return
        }
        guard let pinch, !pinch.isSettling else { return }

        if CalendarPinch.lands(value, toFewerDays: pinch.toFewerDays) {
            land(pinch)
        } else {
            goBack(from: pinch)
        }
    }

    /// The calendar moves as the fingers lift, not when the zoom has settled, so nothing waits on it.
    private func land(_ pinch: CalendarPinch) {
        self.pinch?.hasLanded = true
        layerID += 1
        show(pinch.to)
        settle(pinch, at: 1)
    }

    private func goBack(from pinch: CalendarPinch) {
        settle(pinch, at: 0)
    }

    private func settle(_ pinch: CalendarPinch, at progress: Double) {
        self.pinch?.isSettling = true
        withAnimation(.pkQuick) {
            zoom.progress = progress
        } completion: {
            if self.pinch?.id == pinch.id { clearPinch() }
        }
    }

    private func clearPinch() {
        withTransaction(\.disablesAnimations, true) { pinch = nil }
        zoom.midnights = zoom.midnights.filter { $0.key == layerID }
    }

    private func show(_ next: AnchoredSpan) {
        steppedForward = next.anchor > anchor
        anchor = next.anchor
        span = next.span
        cameFromMonth = false
    }

    // MARK: - Navigation between ranges

    private var stepName: String {
        let stepped = effectiveSpan == .day ? CalendarSpan.week : effectiveSpan
        return stepped.label.lowercased()
    }

    private func step(by spans: Int) {
        steppedForward = spans > 0
        anchor = effectiveSpan.step(anchor, by: spans, calendar: calendar)
        announceRange()
    }

    private func goToToday() {
        steppedForward = Date() > anchor
        anchor = Date()
        route.calendarTopHour = nil
        nowPing = UUID()
        announceRange()
    }

    /// High priority, or VoiceOver drops it to say the button just pressed.
    private func announceRange() {
        var spoken = AttributedString(spokenRange)
        FeedbackRecord.note(spokenRange, in: .spoken)
        spoken.accessibilitySpeechAnnouncementPriority = .high
        AccessibilityNotification.Announcement(spoken).post()
    }

    private var weekBars: [String: [Color]]? {
        guard let weekEntries else { return nil }

        return MonthLayout.byDay(weekEntries, days: stripDayStrings, start: \.scheduledStart, end: \.scheduledEnd)
            .mapValues { entries in
                entries.map { CalendarPalette.tint(folderId: $0.folderId, colors: folderColors) }
            }
    }

    /// Fades blocks in and out only where a write or a sync changed the days already on screen.
    private func show(_ loaded: [CalendarEntry], for range: [String]) {
        let isSameRange = range == shownRange
        let animates = isSameRange && !hasJustDropped && !reduceMotion && loaded != entries

        withAnimation(animates ? .desktopBase : nil) { entries = loaded }
        if animates { FeedbackRecord.note("blocks", in: .moved) }
        shownRange = range
        hasJustDropped = false
    }

    private func drop(_ page: PageFacts, on day: String, at minute: Int) {
        hasJustDropped = true
        let dropped = CalendarGeometry.dropSchedule(
            day: day, minute: minute, previousStart: page.scheduledStart, previousEnd: page.scheduledEnd)
        Task {
            await store.move(page, to: dropped.start, end: dropped.end)
        }
    }

    private func dropAllDay(_ page: PageFacts, on day: String) {
        hasJustDropped = true
        let dropped = CalendarGeometry.dropAllDay(
            day: day, previousStart: page.scheduledStart, previousEnd: page.scheduledEnd)
        Task {
            await store.move(page, to: dropped.start, end: dropped.end)
        }
    }

    /// A long press on empty grid: quick add, already set to that slot.
    private func create(on day: String, at minute: Int, minutes: Int?) {
        guard !zoom.hasJustPinched else { return }

        let iso = CalendarGeometry.wallClock(day: day, minute: minute)
        guard let date = StorageTimestamp.wallClock(iso) else { return }
        route.presentQuickAdd(at: date, minutes: minutes, from: store)
    }

    /// A virtual occurrence opens its head page: editing one occurrence on its own would have to
    /// materialise a row first, which is a feature and not a side effect of tapping.
    private func openPage(_ pageId: String, from source: PageSource) {
        route.open(page: pageId, from: source)
    }

    private var folderColors: [String: Color] {
        CalendarPalette.folderColors(store.folders)
    }

    // MARK: - Header

    private var header: some View {
        PaneHeader {
            if cameFromMonth, effectiveSpan == .day {
                Button(action: backToMonth) {
                    HStack(spacing: 2) {
                        Image(systemName: "chevron.backward")
                            .symbolSize(17, weight: .semibold, beside: .subheadline)
                        Text("Month")
                            .font(.pkUI)
                    }
                    .foregroundStyle(.textAction)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(sideRoom: 8)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back to Month")
            }
            Button {
                isJumping.toggle()
            } label: {
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 6) {
                        Text(title)
                            .font(.pkScreenTitle)
                            .foregroundStyle(.textPrimary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                        Image(systemName: "chevron.down")
                            .symbolSize(13, weight: .semibold, beside: .title2)
                            .foregroundStyle(.textTertiary)
                            .rotationEffect(.degrees(isJumping ? 180 : 0))
                    }
                    Text(subline)
                        .font(.pkUISm)
                        .foregroundStyle(.textTertiary)
                        .lineLimit(1)
                }
                .contentShape(Rectangle())
                .pointerHighlight(sideRoom: 8)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Visible days, \(title)")
            .accessibilityValue(isJumping ? "Expanded" : "Collapsed")
        } trailing: {
            HeaderIconButton(systemImage: "chevron.left", label: "Previous") { step(by: -1) }
            HeaderIconButton(systemImage: "chevron.right", label: "Next") { step(by: 1) }
            Button(action: goToToday) {
                Text("Today")
                    .font(.pkUI)
                    .foregroundStyle(showsToday ? Color.textDisabled : Color.textAction)
                    .frame(minWidth: 52, minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .disabled(showsToday)
            .padding(.trailing, 4)
        }
    }

    /// The title in words: no abbreviated weekday, and no dash to be read as one.
    private var spokenRange: String {
        guard let first = days.first, let last = days.last else { return title }

        switch effectiveSpan {
        case .day: return first.formatted(.gregorianDay.weekday(.wide).month(.wide).day())
        case .month: return anchor.formatted(.gregorianDay.month(.wide).year())
        case .threeDays, .week: return String(localized: "\(Self.monthDay(first)) to \(endLabel(from: first, to: last))")
        }
    }

    private var title: String {
        guard let first = days.first, let last = days.last else { return String(localized: "Calendar") }
        if effectiveSpan == .day {
            return first.formatted(.gregorianDay.weekday(.abbreviated).month(.abbreviated).day())
        }
        if effectiveSpan == .month {
            return anchor.formatted(.gregorianDay.month(.wide))
        }
        return "\(Self.monthDay(first)) – \(endLabel(from: first, to: last))"
    }

    private static func monthDay(_ date: Date) -> String {
        date.formatted(.gregorianDay.month(.abbreviated).day())
    }

    /// The range's last day, without its month where the first day has said it.
    private func endLabel(from first: Date, to last: Date) -> String {
        let sameMonth = calendar.isDate(first, equalTo: last, toGranularity: .month)
        return sameMonth ? last.formatted(.gregorianDay.day()) : Self.monthDay(last)
    }

    private var subline: String {
        let year = (days.first ?? anchor).formatted(.gregorianDay.year())
        return "\(year) · \(effectiveSpan.label)"
    }

    private var jumpPanel: some View {
        VStack(spacing: 8) {
            Picker("Show", selection: spanBinding) {
                ForEach(CalendarSpan.offered(in: layout)) { option in
                    Text(option.label).tag(option)
                }
            }
            .pickerStyle(.segmented)
            DatePicker(
                "Go to",
                selection: Binding(
                    get: { anchor },
                    set: { chosen in
                        steppedForward = chosen > anchor
                        anchor = chosen
                        isJumping = false
                    }),
                displayedComponents: .date
            )
            .datePickerStyle(.graphical)
            .datePickerTint(showing: anchor)
        }
        .padding(.horizontal, 12)
        .padding(.top, 12)
        .padding(.bottom, 4)
    }

    /// True when today is already on screen. Disabled rather than hidden so the toolbar does not
    /// reflow as the user pages.
    private var showsToday: Bool {
        dayStrings.contains(WallClockDay.string(from: Date()))
    }

    private var spanBinding: Binding<CalendarSpan> {
        Binding(
            get: { effectiveSpan },
            set: {
                span = $0
                cameFromMonth = false
                isJumping = false
            })
    }

    private func backToMonth() {
        steppedForward = false
        span = .month
        cameFromMonth = false
    }
}
