import PikosCore
import PikosSupport
import SwiftUI

/// A month, a week to a row, as the desktop's month view lays it out.
///
/// Where a column has room for the desktop's titles, a day lists as many as fit. A phone's is too
/// narrow, so there it shows up to three bars in the folders' colours. Both count the rest.
struct MonthGrid: View {
    /// The padded month, as `YYYY-MM-DD` keys, a whole number of weeks.
    let days: [String]
    /// `YYYY-MM`, so days padded in from either side can be drawn quieter.
    let month: String
    /// The day the bar's + adds on, marked as the week strip marks its day.
    let selected: String
    let today: String
    let entries: [CalendarEntry]
    let folderColors: [String: Color]
    let calendar: Calendar
    /// Where the weeks are drawn, in the calendar layer's space.
    let onPlaced: (CGRect) -> Void
    let onOpenDay: (String) -> Void

    private static let barLimit = 3
    /// A column this wide shows about ten letters of a title.
    private static let titledColumnWidth: CGFloat = 88
    private static let titleHeight: CGFloat = 20
    /// The date above a day's titles, and the count of the rest below them.
    private static let heightAroundTitles: CGFloat = 56

    var body: some View {
        let placed = MonthLayout.byDay(
            entries, days: days, start: \.scheduledStart, end: \.scheduledEnd)
        let weeks = stride(from: 0, to: days.count, by: 7).map { Array(days[$0..<min($0 + 7, days.count)]) }

        VStack(spacing: 0) {
            weekdayHeader
            GeometryReader { geometry in
                let rowHeight = max(64, geometry.size.height / CGFloat(max(weeks.count, 1)))
                let showsTitles = geometry.size.width / 7 >= Self.titledColumnWidth
                let titleLimit = max(1, Int((rowHeight - Self.heightAroundTitles) / (Self.titleHeight + 3)))
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(weeks, id: \.first) { week in
                            HStack(spacing: 0) {
                                ForEach(week, id: \.self) { day in
                                    cell(day, entries: placed[day] ?? [], titleLimit: showsTitles ? titleLimit : nil)
                                }
                            }
                            .frame(height: rowHeight)
                            .overlay(alignment: .top) {
                                Rectangle().fill(.borderSecondary).frame(height: 1)
                            }
                        }
                    }
                    .onGeometryChange(for: CGRect.self) { $0.frame(in: PinchedLayer.space) } action: { onPlaced($0) }
                }
                .scrollDisabled(rowHeight * CGFloat(weeks.count) <= geometry.size.height + 1)
            }
            .padding(.bottom, ShellBar.clearance)
        }
        .background(.surfacePrimary)
    }

    private var weekdayHeader: some View {
        let symbols = calendar.shortStandaloneWeekdaySymbols
        let ordered = (0..<7).map { symbols[($0 + calendar.firstWeekday - 1) % 7] }
        return HStack(spacing: 0) {
            ForEach(Array(ordered.enumerated()), id: \.offset) { _, symbol in
                Text(symbol)
                    .sectionLabelStyle()
                    .frame(maxWidth: .infinity)
            }
        }
        .padding(.vertical, 6)
        .accessibilityHidden(true)
    }

    private func cell(_ day: String, entries: [CalendarEntry], titleLimit: Int?) -> some View {
        let limit = titleLimit ?? Self.barLimit
        let isSelected = day == selected
        let isToday = day == today
        let inMonth = day.hasPrefix(month)
        let unselectedInk = isToday ? Color.textAction : (inMonth ? Color.textPrimary : Color.textDisabled)
        return Button {
            onOpenDay(day)
        } label: {
            VStack(spacing: 4) {
                Text(DayLabel.number(day))
                    .font(.system(.subheadline, weight: isSelected || isToday ? .semibold : .regular))
                    .monospacedDigit()
                    .foregroundStyle(isSelected ? Color.textInverse : unselectedInk)
                    .frame(width: 28, height: 28)
                    .background {
                        if isSelected {
                            Circle().fill(isToday ? Color.textAction : Color.textPrimary)
                        }
                    }
                VStack(spacing: 3) {
                    ForEach(entries.prefix(limit), id: \.key) { entry in
                        if titleLimit != nil {
                            titledBar(entry).opacity(inMonth ? 1 : 0.5)
                        } else {
                            Capsule()
                                .fill(CalendarPalette.tint(folderId: entry.folderId, colors: folderColors))
                                .opacity(entry.pageStatus.isClosed || !inMonth ? 0.4 : 1)
                                .frame(height: 4)
                        }
                    }
                    if entries.count > limit {
                        Text("+\(entries.count - limit)")
                            .font(.pkUISm)
                            .monospacedDigit()
                            .foregroundStyle(.textTertiary)
                    }
                }
                .padding(.horizontal, titleLimit == nil ? 6 : 2)
                Spacer(minLength: 0)
            }
            .padding(.top, 4)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableRowStyle())
        .accessibilityLabel(Self.accessibleLabel(day, count: entries.count, isToday: isToday))
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private func titledBar(_ entry: CalendarEntry) -> some View {
        CalendarBlockView(
            title: entry.title, time: nil,
            tint: CalendarPalette.tint(folderId: entry.folderId, colors: folderColors),
            status: entry.pageStatus, height: Self.titleHeight, showsCheckbox: false
        )
        .frame(height: Self.titleHeight)
    }

    private static func accessibleLabel(_ day: String, count: Int, isToday: Bool) -> String {
        guard let date = StorageTimestamp.wallClock(day) else { return day }
        var parts = [date.formatted(.gregorianDay.weekday(.wide).month(.wide).day())]
        if isToday { parts.append(String(localized: "today")) }
        switch count {
        case 0: parts.append(String(localized: "nothing scheduled"))
        case 1: parts.append(String(localized: "1 page"))
        default: parts.append(String(localized: "\(count) pages"))
        }
        return parts.joined(separator: ", ")
    }
}
