import Foundation
import PikosCore
import XCTest

@testable import PikosSupport

final class StarterPagesTests: XCTestCase {
    private struct Shared: Decodable, Equatable {
        struct Folder: Decodable, Equatable {
            let name: String
            let color: String
        }
        struct Page: Decodable, Equatable {
            let title: String
            let lesson: String
            let tags: [String]
            let date: Slot?
        }
        struct Slot: Decodable, Equatable {
            let day: Int
            let start: String
            let end: String
        }
        let folder: Folder
        let pages: [Page]
    }

    func testAreThePagesTheMacPlantsInItsOrder() throws {
        let repo = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let list = repo.appendingPathComponent("packages/core/src/pages/starterPages.json")
        let shared = try JSONDecoder().decode(Shared.self, from: Data(contentsOf: list))

        let ours = Shared(
            folder: .init(name: StarterPages.folderName, color: StarterPages.folderColor),
            pages: StarterPages.all.map { page in
                .init(
                    title: page.title, lesson: page.lesson, tags: StarterPages.tags,
                    date: page.slot.map { .init(day: $0.day, start: $0.start, end: $0.end) })
            })

        XCTAssertEqual(ours, shared)
    }

    func testAPageOpensWithItsLesson() throws {
        for page in StarterPages.all {
            let data = Data(try page.document(welcomeId: "welcome-id").utf8)
            let root = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
            let blocks = try XCTUnwrap(root["content"] as? [[String: Any]])
            let words = blocks.first?["content"] as? [[String: Any]]

            XCTAssertEqual(words?.first?["text"] as? String, page.lesson, page.title)
        }
    }

    func testAFirstLaunchLateAtNightDatesAPageTheNextMorning() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        let lateOnTheLastOfTheMonth = try XCTUnwrap(
            calendar.date(from: DateComponents(year: 2026, month: 3, day: 31, hour: 23, minute: 50)))

        let schedule = StarterPages.Slot(day: 1, start: "09:00", end: "09:30")
            .schedule(from: lateOnTheLastOfTheMonth, calendar: calendar)

        XCTAssertEqual(schedule.start, "2026-04-01T09:00:00")
        XCTAssertEqual(schedule.end, "2026-04-01T09:30:00")
    }

    func testOnePageLinksToTheWelcomePage() throws {
        let linking = try StarterPages.all.filter { try $0.document(welcomeId: "welcome-id").contains("pageLink") }

        XCTAssertEqual(linking.map(\.title), ["Link this page to another"])
        XCTAssertTrue(try linking[0].document(welcomeId: "welcome-id").contains(#""pageId":"welcome-id""#))
    }

    func testTheTimedExamplesGetATimeWhenTypedIn() {
        for line in StarterPages.timedExamples {
            guard case .single(let page)? = parseQuickAdd(input: line, reference: "2026-03-16T12:00:00") else {
                XCTFail("“\(line)” should be one page")
                continue
            }
            XCTAssertEqual(page.scheduledStart?.contains("T"), true, line)
        }
    }

    func testTheRepeatingExampleRepeatsWhenTypedIn() {
        let result = parseQuickAdd(input: StarterPages.repeatingExample, reference: "2026-03-16T12:00:00")

        guard case .recurring? = result else { return XCTFail("it should repeat") }
    }
}
