import CoreText
import XCTest

@testable import PikosSupport

final class ChipRowsTests: XCTestCase {
    private static let gap: CGFloat = 6
    /// The header's 20 points on each side.
    private static let phones: [CGFloat] = [320, 375, 393, 440].map { $0 - 40 }

    func testAPageWithEverythingSetTakesTwoRowsOnEveryPhone() {
        let page = Self.chips(
            folder: "Health", day: "Tomorrow", time: "3:00pm", repeats: "Weekdays", priority: "High",
            tags: ["health", "family"])

        for width in Self.phones.dropFirst() { XCTAssertEqual(rows(of: page, in: width), 2, "\(width)") }
        XCTAssertGreaterThan(
            page.rows(drawnAs: .whole(tagCount: 2), in: 353, gap: Self.gap), 2, "which it doesn't drawn whole")
        XCTAssertEqual(fit(page, in: 353), ChipRows(tags: .named(1)), "only the second tag gives way")
    }

    func testEightTagsAreNamedWhileThereIsRoomThenCounted() {
        let page = Self.chips(
            folder: "Travel", day: "Fri, Jan 8", time: nil, repeats: nil, priority: nil,
            tags: ["trip", "packing", "family", "errands", "summer", "lists", "car", "beach"])

        for width in Self.phones {
            XCTAssertEqual(rows(of: page, in: width), 2, "\(width)")
        }
        for width in Self.phones.dropFirst() {
            guard case .named(let shown) = fit(page, in: width).tags else {
                XCTFail("some tags are named at \(width)")
                continue
            }
            XCTAssertTrue((1..<8).contains(shown), "\(shown) named at \(width)")
        }
    }

    func testLongNamesAndATimeRangeTakeTwoRowsOnAllButTheNarrowestPhone() {
        let page = Self.chips(
            folder: "Kitchen and bathroom renovation", day: "Wed, Jan 13", time: "3–4:30pm", start: "3:00pm",
            repeats: "Every 2 weeks", priority: "Urgent", tags: ["invoices", "renovation", "money"])

        for width in Self.phones.dropFirst() { XCTAssertEqual(rows(of: page, in: width), 2, "\(width)") }
        XCTAssertEqual(rows(of: page, in: Self.phones[0]), 3, "320 points can't hold it in two")
    }

    func testEachDetailGivesWayInTurnAndOnlyWhenItHasTo() {
        let page = ChipRows.Widths(
            status: 50, folder: 140, cutFolder: 100, when: 90, whenWithoutEnd: 60, reminder: nil, repeats: 80,
            repeatIcon: 30, priority: 80, priorityIcon: 30, tags: [40, 40], moreTags: { _ in 20 }, tagCount: 20)
        var turns: [ChipRows] = []
        for width in stride(from: CGFloat(330), through: 150, by: -1) {
            let fit = ChipRows.fitting(page, in: width, gap: 0)
            if fit != turns.last { turns.append(fit) }
        }

        XCTAssertEqual(
            turns.map(Self.givenUp),
            ["", "tags", "folder", "folder repeat tags", "folder repeat end", "folder repeat end tags", "folder repeat end tags-gone",
             "folder repeat end priority tags-gone"])
    }

    private static func givenUp(_ fit: ChipRows) -> String {
        let tags = [ChipRows.Tags.counted: "tags", .hidden: "tags-gone"]
        let parts = [
            fit.cutsFolder ? "folder" : nil, fit.repeatIsIcon ? "repeat" : nil, fit.hidesEndTime ? "end" : nil,
            fit.priorityIsIcon ? "priority" : nil, tags[fit.tags],
        ]
        return parts.compactMap { $0 }.joined(separator: " ")
    }

    func testAUsualPageIsDrawnWhole() {
        let page = Self.chips(folder: "Personal", day: "Today", time: "3:00pm", repeats: nil, priority: nil, tags: ["home"])

        XCTAssertEqual(fit(page, in: 353), .whole(tagCount: 1))
    }

    private func fit(_ page: ChipRows.Widths, in width: CGFloat) -> ChipRows {
        ChipRows.fitting(page, in: width, gap: Self.gap)
    }

    private func rows(of page: ChipRows.Widths, in width: CGFloat) -> Int {
        page.rows(drawnAs: fit(page, in: width), in: width, gap: Self.gap)
    }

    /// The widths the phone draws at the default text size.
    private static func chips(
        folder: String, day: String, time: String?, start: String? = nil, repeats: String?, priority: String?,
        tags: [String]
    ) -> ChipRows.Widths {
        let icon: CGFloat = 16
        let unset = icon + 16
        let set = icon + 20
        func named(_ words: String) -> CGFloat { set + 6 + text(words) }
        func when(_ time: String?) -> CGFloat { named(day) + 1 + (time.map { text($0) + 20 } ?? set) }

        return ChipRows.Widths(
            status: named("Open"), folder: named(folder), cutFolder: min(named(folder), 186), when: when(time),
            whenWithoutEnd: when(start ?? time), reminder: set, repeats: repeats.map(named) ?? unset,
            repeatIcon: repeats == nil ? unset : set, priority: priority.map(named) ?? unset,
            priorityIcon: priority == nil ? unset : set, tags: tags.map { text("#\($0)") + 20 },
            moreTags: { text("+\($0)") + 20 }, tagCount: named("\(tags.count)"))
    }

    private static func text(_ words: String) -> CGFloat {
        let font = CTFontCreateUIFontForLanguage(.system, 13, nil)!
        let line = CTLineCreateWithAttributedString(
            NSAttributedString(string: words, attributes: [.init(kCTFontAttributeName as String): font]))
        return CTLineGetTypographicBounds(line, nil, nil, nil)
    }
}
