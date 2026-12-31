import Foundation

/// The pages a new workspace starts with. Each one teaches a single thing by being it.
///
/// Titles, order, folder, tags, lessons and dates are shared with the Mac through
/// packages/core/src/pages/starterPages.json, and a page's lesson is its first line. The rest is
/// each app's own, since one says click and the other says tap.
///
/// Two pages sit on tomorrow morning's calendar (PKOS-0258), so the week isn't empty while Today is
/// left for the person's own first page. They never remind: a reminder due would ask for notification
/// permission before the person has made a page, and a refusal there keeps reminders off until they
/// find Settings.
public enum StarterPages {
    public struct Slot: Equatable, Sendable {
        /// Days after the first launch.
        public let day: Int
        public let start: String
        public let end: String

        /// The slot as the workspace stores it, for a first launch at `now`.
        public func schedule(
            from now: Date, calendar: Calendar = .current
        ) -> (start: String, end: String) {
            let date = calendar.date(byAdding: .day, value: day, to: now) ?? now
            let onDay = DayLabel.today(calendar, now: date)

            return ("\(onDay)T\(start):00", "\(onDay)T\(end):00")
        }
    }

    public struct StarterPage {
        public let title: String
        public let lesson: String
        public let slot: Slot?
        /// What comes after the lesson.
        let blocks: [Block]

        /// The body as Tiptap JSON. `welcomeId` is the first page's id, for the page that links to it.
        public func document(welcomeId: String?) throws -> String {
            let nodes = ([.paragraph(lesson)] + blocks).map { $0.node(welcomeId: welcomeId) }
            let root: [String: Any] = ["type": "doc", "content": nodes]
            let data = try JSONSerialization.data(withJSONObject: root)

            return String(decoding: data, as: UTF8.self)
        }
    }

    public static let folderColor = "#6366f1"
    public static let tags = ["tutorial"]

    public static var folderName: String { String(localized: "Start here") }

    /// Shown as lines to type into Quick Add, so each must parse to a page with a time.
    static let timedExamples = [
        "book club thursday 7pm",
        "go for a run tomorrow 7am for 30m #health",
    ]
    static let repeatingExample = "water the plants every sunday 10am"

    public static var all: [StarterPage] { [welcome, calendar, link, repeats, tips] }

    private static var welcome: StarterPage {
        StarterPage(
            title: welcomeTitle,
            lesson: String(localized: "Every page is a note you can tick off."),
            slot: Slot(day: 1, start: "09:00", end: "09:30"),
            blocks: [
                .paragraph(String(localized: "Write anything you like here. Then tick its box in the list, and it’s done.")),
                .paragraph(
                    String(
                        localized: "Your pages stay on this device unless you turn on iCloud sync. There is no account, and nothing is tracked.")),
                .paragraph(
                    String(
                        localized: "The other pages in this folder each show you one thing to try. When you’re finished with them, tap the title at the top of the list, tap Edit beside Folders, and delete Start here. The pages go with it.")),
            ])
    }

    private static var calendar: StarterPage {
        StarterPage(
            title: String(localized: "Put this page on your calendar"),
            lesson: String(localized: "With a time, it’s an event too."),
            slot: nil,
            blocks: [
                .paragraph(
                    String(
                        localized: "Tap Schedule under the title, type a day and a time, like fri 3pm, and tap Done. Then go back and tap the calendar button at the bottom to find it there.")),
                .paragraph(String(localized: "It’s still this page. Tap its block to come back here.")),
                .paragraph(String(localized: "You can also say the time when you add a page. Tap + and type:")),
                .bullets(timedExamples),
            ])
    }

    private static var link: StarterPage {
        StarterPage(
            title: String(localized: "Link this page to another"),
            lesson: String(localized: "Keep a plan one step from its notes."),
            slot: Slot(day: 1, start: "09:30", end: "10:00"),
            blocks: [
                .linkToWelcome(
                    before: String(localized: "This is a link: "),
                    after: String(localized: ". Tap it to go to that page, then go back to return here.")),
                .paragraph(
                    String(
                        localized: "To make one of your own, tap the line below, type [[ and pick a page.")),
                .blankLine,
            ])
    }

    private static var repeats: StarterPage {
        StarterPage(
            title: String(localized: "Make this page repeat"),
            lesson: String(localized: "Every day, week, or month."),
            slot: nil,
            blocks: [
                .paragraph(
                    String(
                        localized: "Tap Schedule under the title and pick the day it starts. Then tap the repeat button (the two arrows) and pick how often. Every date is on your calendar.")),
                .paragraph(
                    String(
                        localized: "Tick it off and only that date is done. To drop a later date, hold it on the calendar, choose Delete, then Delete this date.")),
                .paragraph(String(localized: "You can also say it when you add a page. Tap + and type:")),
                .bullets([repeatingExample]),
            ])
    }

    private static var tips: StarterPage {
        StarterPage(
            title: String(localized: "Shortcuts and tips"),
            lesson: String(localized: "Here when you want them."),
            slot: nil,
            blocks: [
                .heading(String(localized: "In a list")),
                .bullets([
                    String(localized: "Swipe a page left: Send it to another day, file it, or delete it"),
                    String(localized: "Hold a page: Everything else you can do with it"),
                    String(localized: "Tap the title at the top: Switch between Today, Upcoming, your Inbox, and folders"),
                    String(localized: "Tap Select: Act on several pages at once"),
                ]),
                .heading(String(localized: "Adding a page")),
                .bullets([
                    String(localized: "#word: Add a tag"),
                    String(localized: "!high: Set the priority"),
                ]),
                .heading(String(localized: "Writing")),
                .bullets([String(localized: "Aa above the keyboard: Headings, numbered lists, quotes, and more")]),
                .heading(String(localized: "Calendar")),
                .bullets([
                    String(localized: "Tap Today to jump back to today"),
                    String(localized: "Hold an empty slot to add a page there"),
                    String(localized: "Hold a block’s bottom edge and drag to change how long it runs"),
                ]),
                .heading(String(localized: "Without opening Pikos")),
                .bullets([
                    String(localized: "Widget: Add one to your Home Screen and tap its + to start a page"),
                    String(localized: "Share: In another app, tap Share and choose Pikos to keep a link or some text"),
                    String(localized: "Siri: Say “Hey Siri, add a page to Pikos”"),
                    String(localized: "Control Center and the Action button: Add New Page, on iOS 18 and later"),
                ]),
                .paragraph(
                    String(
                        localized: "Pikos reminds you 10 minutes before a page starts. Change that in Settings › Reminders.")),
            ])
    }

    private static var welcomeTitle: String { String(localized: "Welcome to Pikos") }

    enum Block {
        case paragraph(String)
        case blankLine
        case heading(String)
        case bullets([String])
        case linkToWelcome(before: String, after: String)

        func node(welcomeId: String?) -> [String: Any] {
            switch self {
            case .paragraph(let words):
                return Self.paragraph([Self.text(words)])

            case .blankLine:
                return Self.paragraph([])

            case .heading(let words):
                return ["type": "heading", "attrs": ["level": 3], "content": [Self.text(words)]]

            case .bullets(let items):
                let nodes = items.map { item -> [String: Any] in
                    ["type": "listItem", "content": [Self.paragraph([Self.text(item)])]]
                }
                return ["type": "bulletList", "content": nodes]

            case .linkToWelcome(let before, let after):
                let title = StarterPages.welcomeTitle
                let link: [String: Any] =
                    welcomeId.map { id in
                        ["type": "pageLink", "attrs": ["label": NSNull(), "pageId": id, "title": title]]
                    } ?? Self.text(title)
                return Self.paragraph([Self.text(before), link, Self.text(after)])
            }
        }

        private static func text(_ words: String) -> [String: Any] {
            ["type": "text", "text": words]
        }

        private static func paragraph(_ content: [[String: Any]]) -> [String: Any] {
            ["type": "paragraph", "content": content]
        }
    }
}
