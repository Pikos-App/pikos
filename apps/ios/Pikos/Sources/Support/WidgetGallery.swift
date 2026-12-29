#if DEBUG
    import PikosCore
    import PikosSupport
    import SwiftUI
    import WidgetKit

    /// Every widget's own view at its family's size over sample entries, for the screen tour: no test
    /// can photograph a home screen. Launched with `-PikosWidgetGallery <board>`, one of `list`, `now`,
    /// `lock`, `lock-edge`, `list-edge`, `list-long`, `now-edge`, `now-tight`, `now-started`, `empty` and
    /// `placeholder`, and with `-PikosWidgetGalleryDark YES` for the dark theme or
    /// `-PikosWidgetGalleryTinted YES` for the home screen's clear and tinted looks.
    ///
    /// Sizes are the HIG's for a 6.1-inch iPhone, or with `-PikosWidgetGalleryPhone smallest` or
    /// `largest`, for an iPhone SE or a Pro Max. The lock screen is approximate: its vibrant
    /// rendering belongs to the system, so the accessories are drawn monochrome on a dark ground.
    struct WidgetGallery: View {
        static var requestedBoard: String? { UserDefaults.standard.string(forKey: "PikosWidgetGallery") }
        private static var isDark: Bool { UserDefaults.standard.bool(forKey: "PikosWidgetGalleryDark") }
        static var isTinted: Bool { UserDefaults.standard.bool(forKey: "PikosWidgetGalleryTinted") }

        let board: String
        private let sample = GallerySample(now: .now)

        var body: some View {
            VStack(alignment: .leading, spacing: 12) {
                Text(board).font(.caption.monospaced()).foregroundStyle(.secondary)
                switch board {
                case "now": nowBoard
                case "lock": lockBoard
                case "lock-edge": lockEdgeBoard
                case "list-edge": listEdgeBoard
                case "list-long": listLongBoard
                case "now-edge": nowEdgeBoard
                case "now-tight": nowTightBoard
                case "now-started": nowStartedBoard
                case "empty": emptyBoard
                case "placeholder": placeholderBoard
                default: listBoard
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 32)
            .padding(.top, 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            // access-ok: stands in for a wallpaper.
            .background(Color(white: ground))
            .preferredColorScheme(Self.isDark || isLock ? .dark : .light)
        }

        private var isLock: Bool { board.hasPrefix("lock") }

        private var ground: Double {
            if isLock { return 0.12 }
            if Self.isTinted { return 0.35 }

            return Self.isDark ? 0.2 : 0.82
        }

        private var listBoard: some View {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 22) {
                    HomeTile(.systemSmall) { ListWidgetView(entry: sample.today, family: .systemSmall) }
                    HomeTile(.systemSmall) { ListWidgetView(entry: sample.inbox, family: .systemSmall) }
                }
                HomeTile(.systemMedium) { ListWidgetView(entry: sample.today, family: .systemMedium) }
                HomeTile(.systemLarge) { ListWidgetView(entry: sample.today, family: .systemLarge) }
            }
        }

        private var nowBoard: some View {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 22) {
                    HomeTile(.systemSmall) { NowWidgetView(entry: sample.nowFree, family: .systemSmall) }
                    HomeTile(.systemSmall) { NowWidgetView(entry: sample.nowBusy, family: .systemSmall) }
                }
                HomeTile(.systemMedium) { NowWidgetView(entry: sample.nowFree, family: .systemMedium) }
                HomeTile(.systemLarge) { NowWidgetView(entry: sample.nowFree, family: .systemLarge) }
            }
        }

        private var lockBoard: some View {
            VStack(alignment: .leading, spacing: 18) {
                Text("List").font(.caption).foregroundStyle(.secondary)
                LockTile(.accessoryInline) { ListWidgetView(entry: sample.today, family: .accessoryInline) }
                HStack(spacing: 12) {
                    LockTile(.accessoryCircular) { ListWidgetView(entry: sample.today, family: .accessoryCircular) }
                    LockTile(.accessoryCircular) { ListWidgetView(entry: sample.upcoming, family: .accessoryCircular) }
                    LockTile(.accessoryRectangular) {
                        ListWidgetView(entry: sample.today, family: .accessoryRectangular)
                    }
                }
                LockTile(.accessoryRectangular) { ListWidgetView(entry: sample.empty, family: .accessoryRectangular) }
                LockTile(.accessoryInline) { ListWidgetView(entry: sample.listFailure, family: .accessoryInline) }
                LockTile(.accessoryInline) { NowWidgetView(entry: sample.nowFailure, family: .accessoryInline) }
                Text("Now").font(.caption).foregroundStyle(.secondary)
                LockTile(.accessoryInline) { NowWidgetView(entry: sample.nowFree, family: .accessoryInline) }
                LockTile(.accessoryInline) { NowWidgetView(entry: sample.nowBusy, family: .accessoryInline) }
                HStack(spacing: 12) {
                    LockTile(.accessoryRectangular) {
                        NowWidgetView(entry: sample.nowFree, family: .accessoryRectangular)
                    }
                    LockTile(.accessoryRectangular) {
                        NowWidgetView(entry: sample.nowBusy, family: .accessoryRectangular)
                    }
                }
            }
        }

        /// Long titles, pages on other days, a failure in each shape, and the focus timer's activity.
        private var lockEdgeBoard: some View {
            VStack(alignment: .leading, spacing: 12) {
                LockTile(.accessoryInline) { ListWidgetView(entry: sample.upcoming, family: .accessoryInline) }
                LockTile(.accessoryInline) { NowWidgetView(entry: sample.nowLong, family: .accessoryInline) }
                HStack(spacing: 12) {
                    LockTile(.accessoryCircular) { ListWidgetView(entry: sample.longFolder, family: .accessoryCircular) }
                    LockTile(.accessoryCircular) { ListWidgetView(entry: sample.listFailure, family: .accessoryCircular) }
                }
                HStack(spacing: 12) {
                    LockTile(.accessoryRectangular) {
                        ListWidgetView(entry: sample.upcoming, family: .accessoryRectangular)
                    }
                    LockTile(.accessoryRectangular) {
                        ListWidgetView(entry: sample.longTitles, family: .accessoryRectangular)
                    }
                }
                HStack(spacing: 12) {
                    LockTile(.accessoryRectangular) {
                        ListWidgetView(entry: sample.listFailure, family: .accessoryRectangular)
                    }
                    LockTile(.accessoryRectangular) {
                        NowWidgetView(entry: sample.nowFailure, family: .accessoryRectangular)
                    }
                }
                HStack(spacing: 12) {
                    LockTile(.accessoryRectangular) {
                        NowWidgetView(entry: sample.nowLong, family: .accessoryRectangular)
                    }
                    LockTile(.accessoryRectangular) {
                        NowWidgetView(entry: sample.nowEmpty, family: .accessoryRectangular)
                    }
                }
                FocusBanner(
                    title: "Quarterly planning with the whole design and engineering group",
                    startedAt: .now.addingTimeInterval(-3753)
                )
                // access-ok: stands in for the lock screen's own ground.
                .background(.black, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("focus activity")
            }
        }

        private var listEdgeBoard: some View {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 22) {
                    HomeTile(.systemSmall) { ListWidgetView(entry: sample.longTitles, family: .systemSmall) }
                    HomeTile(.systemSmall) { ListWidgetView(entry: sample.empty, family: .systemSmall) }
                }
                HomeTile(.systemMedium) { ListWidgetView(entry: sample.longTitles, family: .systemMedium) }
                HomeTile(.systemMedium) { ListWidgetView(entry: sample.upcoming, family: .systemMedium) }
                HStack(spacing: 22) {
                    HomeTile(.systemSmall) { ListWidgetView(entry: sample.listFailure, family: .systemSmall) }
                    HomeTile(.systemSmall) { ListWidgetView(entry: sample.longFolder, family: .systemSmall) }
                }
            }
        }

        /// Every home-screen size over the same long titles, for the test that each is cut inside its widget.
        private var listLongBoard: some View {
            VStack(alignment: .leading, spacing: 12) {
                HomeTile(.systemSmall) { ListWidgetView(entry: sample.longTitles, family: .systemSmall) }
                HomeTile(.systemMedium) { ListWidgetView(entry: sample.longTitles, family: .systemMedium) }
                HomeTile(.systemLarge) { ListWidgetView(entry: sample.longTitles, family: .systemLarge) }
            }
        }

        private var nowEdgeBoard: some View {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 22) {
                    HomeTile(.systemSmall) { NowWidgetView(entry: sample.nowLong, family: .systemSmall) }
                    HomeTile(.systemSmall) { NowWidgetView(entry: sample.nowEmpty, family: .systemSmall) }
                }
                HomeTile(.systemMedium) { NowWidgetView(entry: sample.nowLong, family: .systemMedium) }
                HomeTile(.systemMedium) { NowWidgetView(entry: sample.nowEmpty, family: .systemMedium) }
                HStack(spacing: 22) {
                    HomeTile(.systemSmall) { NowWidgetView(entry: sample.nowFailure, family: .systemSmall) }
                    HomeTile(.systemSmall) { NowWidgetView(entry: sample.nowBusy, family: .systemSmall) }
                }
            }
        }

        /// Quarter hours back to back, without and with all-day pages, and two and three pages at once.
        private var nowTightBoard: some View {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) {
                    HomeTile(.systemSmall) { NowWidgetView(entry: sample.nowQuarters, family: .systemSmall) }
                    HomeTile(.systemSmall) { NowWidgetView(entry: sample.nowQuartersAllDay, family: .systemSmall) }
                }
                HStack(spacing: 12) {
                    HomeTile(.systemSmall) { NowWidgetView(entry: sample.nowTwoAtOnce, family: .systemSmall) }
                    HomeTile(.systemSmall) { NowWidgetView(entry: sample.nowThreeAtOnce, family: .systemSmall) }
                }
                HomeTile(.systemMedium) { NowWidgetView(entry: sample.nowQuartersAllDay, family: .systemMedium) }
                HomeTile(.systemMedium) { NowWidgetView(entry: sample.nowThreeAtOnce, family: .systemMedium) }
            }
        }

        /// A page an hour old when the widget's hours start, and one that runs past the end of the smaller sizes'.
        private var nowStartedBoard: some View {
            VStack(alignment: .leading, spacing: 12) {
                HomeTile(.systemSmall) { NowWidgetView(entry: sample.nowStarted, family: .systemSmall) }
                HomeTile(.systemMedium) { NowWidgetView(entry: sample.nowStarted, family: .systemMedium) }
                HomeTile(.systemLarge) { NowWidgetView(entry: sample.nowStarted, family: .systemLarge) }
            }
        }

        private var emptyBoard: some View {
            VStack(alignment: .leading, spacing: 12) {
                HomeTile(.systemLarge) { ListWidgetView(entry: sample.empty, family: .systemLarge) }
                HomeTile(.systemLarge) { NowWidgetView(entry: sample.nowEmpty, family: .systemLarge) }
            }
        }

        /// What WidgetKit draws before a widget's first read, without its redaction, which hides the
        /// rows from a test.
        private var placeholderBoard: some View {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 22) {
                    HomeTile(.systemSmall) { ListWidgetView(entry: .placeholder, family: .systemSmall) }
                    HomeTile(.systemSmall) { NowWidgetView(entry: .placeholder, family: .systemSmall) }
                }
                HomeTile(.systemMedium) { ListWidgetView(entry: .placeholder, family: .systemMedium) }
                HomeTile(.systemLarge) { NowWidgetView(entry: .placeholder, family: .systemLarge) }
            }
        }
    }

    private func gallerySize(_ family: WidgetFamily) -> CGSize {
        switch (UserDefaults.standard.string(forKey: "PikosWidgetGalleryPhone"), family) {
        case ("smallest", .systemSmall): return CGSize(width: 148, height: 148)
        case ("smallest", .systemMedium): return CGSize(width: 321, height: 148)
        case ("largest", .systemSmall): return CGSize(width: 170, height: 170)
        case ("largest", .systemMedium): return CGSize(width: 364, height: 170)
        default: break
        }

        return switch family {
        case .systemSmall: CGSize(width: 158, height: 158)
        case .systemMedium: CGSize(width: 338, height: 158)
        case .systemLarge: CGSize(width: 338, height: 354)
        case .accessoryCircular: CGSize(width: 72, height: 72)
        case .accessoryRectangular: CGSize(width: 160, height: 72)
        default: CGSize(width: 234, height: 26)
        }
    }

    /// A home-screen widget: the system's 16pt content margins over the widget's container background.
    private struct HomeTile<Content: View>: View {
        let family: WidgetFamily
        @ViewBuilder let content: Content

        init(_ family: WidgetFamily, @ViewBuilder content: () -> Content) {
            self.family = family
            self.content = content()
        }

        var body: some View {
            let size = gallerySize(family)
            tile
                .frame(width: size.width, height: size.height, alignment: .topLeading)
                // access-ok: stands in for the home screen's glass.
                .background(WidgetGallery.isTinted ? AnyShapeStyle(.white.opacity(0.15)) : AnyShapeStyle(WidgetGround.style))
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("\(family) widget")
        }

        /// In the clear and tinted looks the system drops the ground and paints every colour white, keeping
        /// only its opacity.
        @ViewBuilder private var tile: some View {
            if WidgetGallery.isTinted {
                content.padding(16).environment(\.widgetRenderingMode, .accented).brightness(1)
            } else {
                content.padding(16)
            }
        }
    }

    private struct LockTile<Content: View>: View {
        let family: WidgetFamily
        @ViewBuilder let content: Content

        init(_ family: WidgetFamily, @ViewBuilder content: () -> Content) {
            self.family = family
            self.content = content()
        }

        var body: some View {
            let size = gallerySize(family)
            content
                .environment(\.widgetRenderingMode, .vibrant)
                .saturation(0)
                .frame(width: size.width, height: size.height, alignment: family == .accessoryRectangular ? .leading : .center)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("\(family) tile")
                .overlay {
                    RoundedRectangle(cornerRadius: family == .accessoryCircular ? size.width / 2 : 10)
                        // access-ok: an outline on the lock board, which is always dark.
                        .strokeBorder(.white.opacity(0.15), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                }
        }
    }

    /// Pages placed around the moment the gallery opens, so every relative time reads sensibly.
    private struct GallerySample {
        let today: ListEntry
        let inbox: ListEntry
        let upcoming: ListEntry
        let empty: ListEntry
        let longTitles: ListEntry
        let longFolder: ListEntry
        let listFailure: ListEntry
        let nowFree: NowEntry
        let nowBusy: NowEntry
        let nowLong: NowEntry
        let nowEmpty: NowEntry
        let nowFailure: NowEntry
        let nowQuarters: NowEntry
        let nowQuartersAllDay: NowEntry
        let nowTwoAtOnce: NowEntry
        let nowThreeAtOnce: NowEntry
        let nowStarted: NowEntry

        init(now: Date) {
            let calendar = Calendar.current
            let base = calendar.date(bySetting: .second, value: 0, of: now) ?? now
            let minute = calendar.component(.minute, from: base)
            let rounded = calendar.date(byAdding: .minute, value: -(minute % 5), to: base) ?? base
            func at(_ minutes: Int, day: Int = 0) -> String {
                let date = calendar.date(byAdding: .minute, value: minutes + day * 24 * 60, to: rounded) ?? rounded
                return WallClockDay.instant(from: date)
            }
            func day(_ offset: Int) -> String {
                WallClockDay.string(from: calendar.date(byAdding: .day, value: offset, to: now) ?? now)
            }
            let todayKey = day(0)

            let tax = Self.page("tax", "File Q1 estimated tax payment", start: at(-120), end: at(-60), priority: 1)
            let desk = Self.page("desk", "Order FlexiSpot E7 frame", start: at(-200), priority: 3)
            let model = Self.page("model", "Design recipe data model", start: at(-20), end: at(25))
            let mom = Self.page("mom", "Call mom", start: at(40), end: at(70))
            let dinner = Self.page("dinner", "Dinner with Sam", start: at(180), end: at(270))
            let transfer = Self.page("transfer", "Transfer $1,200 to HYSA", start: todayKey, priority: 2)
            let plants = Self.page("plants", "Water the plants", start: at(-90), recurring: true)
            let todayPages = [tax, desk, transfer, plants, model, mom, dinner]

            today = ListEntry(date: now, list: .today, pages: todayPages, today: todayKey, failure: nil)
            inbox = ListEntry(
                date: now, list: .inbox,
                pages: [
                    Self.page("car", "Book the car in for a service"),
                    Self.page("garden", "Ideas for the garden"),
                ], today: todayKey, failure: nil)
            upcoming = ListEntry(
                date: now, list: .upcoming,
                pages: [
                    Self.page("gym", "Gym: legs day", start: "\(day(1))T07:00:00", end: "\(day(1))T08:00:00"),
                    Self.page("sprint", "Sprint planning, sprint 14", start: "\(day(1))T10:00:00", priority: 2),
                    Self.page("palette", "Implement search command palette", start: "\(day(2))T10:00:00"),
                    Self.page("wedding", "Emmy and Brian Wedding Weekend", start: day(4), end: day(6)),
                ], today: todayKey, failure: nil)
            empty = ListEntry(
                date: now, list: ListChoice(id: "folder:reading", name: "Reading"), pages: [], today: todayKey,
                failure: nil)
            longTitles = ListEntry(
                date: now, list: .inbox,
                pages: [
                    Self.page(
                        "l1", "Get three contractor quotes for the kitchen and compare what each includes",
                        start: day(-3), priority: 1),
                    Self.page("l2", "Renew the passport before the summer trip to Lisbon and Porto", start: at(90)),
                    Self.page("l3", "Supercalifragilisticexpialidocious-word-that-never-breaks"),
                    Self.page("l4", "Ask Sam about the weekend"),
                    Self.page("l5", "One more page to overflow the list"),
                ], today: todayKey, failure: nil)
            longFolder = ListEntry(
                date: now, list: ListChoice(id: "folder:long", name: "Home renovation and garden projects"),
                pages: [Self.page("r1", "Replace countertops"), Self.page("r2", "Repaint cabinets")],
                today: todayKey, failure: nil)
            listFailure = ListEntry(
                date: now, list: .today, pages: [], today: todayKey, failure: "Open Pikos to finish updating")

            let between = calendar.date(byAdding: .minute, value: 30, to: rounded) ?? now
            nowFree = Self.now(at: between, pages: todayPages)
            nowBusy = Self.now(at: now, pages: todayPages)
            let meeting = Self.page(
                "long", "Quarterly planning with the whole design and engineering group", start: at(-30),
                end: at(60))
            nowLong = Self.now(at: now, pages: [meeting, tax, mom])
            nowEmpty = Self.now(at: now, pages: [])
            nowFailure = NowEntry(
                date: now, plan: NowPlan(items: [], now: now), pages: [], failure: "Open Pikos to finish updating")

            // At a fixed hour: near midnight the hours shown would no longer start at the first page.
            let twoOClock = calendar.date(bySettingHour: 14, minute: 0, second: 0, of: now) ?? now
            func timed(_ id: String, _ title: String, _ start: String, _ end: String) -> PageSummary {
                Self.page(id, title, start: "\(todayKey)T\(start):00", end: "\(todayKey)T\(end):00")
            }
            let quarters = [
                timed("q1", "Call the dentist", "14:00", "14:15"), timed("q2", "Send the invoice", "14:15", "14:30"),
            ]
            let allDay = [transfer, Self.page("bins", "Take the bins out", start: todayKey)]
            let atOnce = [
                timed("o1", "Budget review", "14:00", "15:00"), timed("o2", "Pick up parcel", "14:15", "15:00"),
                timed("o3", "Laundry", "14:30", "15:00"),
            ]
            nowQuarters = Self.now(at: twoOClock, pages: quarters)
            nowQuartersAllDay = Self.now(at: twoOClock, pages: quarters + allDay)
            nowTwoAtOnce = Self.now(at: twoOClock, pages: Array(atOnce.prefix(2)))
            nowThreeAtOnce = Self.now(at: twoOClock, pages: atOnce)
            nowStarted = Self.now(
                at: twoOClock,
                pages: [
                    timed("s1", "Budget review", "13:00", "15:00"), timed("s2", "Call mom", "15:15", "16:00"),
                    timed("s3", "Laundry", "16:45", "17:45"),
                ])
        }

        private static func now(at instant: Date, pages: [PageSummary]) -> NowEntry {
            NowEntry(date: instant, plan: NowSource.plan(pages, at: instant), pages: pages, failure: nil)
        }

        private static func page(
            _ id: String, _ title: String, start: String? = nil, end: String? = nil, priority: Int64 = 0,
            recurring: Bool = false
        ) -> PageSummary {
            PageSummary(
                id: id, folderId: nil, title: title, subtitle: nil, status: "todo", priority: priority, tags: [],
                sortOrder: 0, scheduledStart: start, scheduledEnd: end, completedAt: nil, parentId: nil,
                createdAt: "", updatedAt: "", isRecurring: recurring, scheduleLocked: false)
        }
    }
#endif
