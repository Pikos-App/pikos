/// One thing a person does to the workspace, each starting and ending on the Inbox.
enum RandomMove: Equatable, CustomStringConvertible {
    case add(String, repeatsDaily: Bool)
    case type(String, into: String)
    case tick(String)
    case delete(String)
    case undoDelete(String)
    case restore(String)
    case search(String)
    case background
    case kill

    var description: String {
        switch self {
        case .add(let title, let repeatsDaily): "add “\(title)”\(repeatsDaily ? ", every day" : "")"
        case .type(let word, let title): "type “\(word)” into “\(title)”"
        case .tick(let title): "tick “\(title)”"
        case .delete(let title): "delete “\(title)”"
        case .undoDelete(let title): "undo deleting “\(title)”"
        case .restore(let title): "restore “\(title)”"
        case .search(let title): "search for “\(title)”"
        case .background: "leave the app and come back"
        case .kill: "kill the app and open it"
        }
    }
}

/// What the pages a run has added should be after its moves so far.
struct ExpectedPages {
    struct ExpectedPage {
        enum Place { case open, done, trash }

        let title: String
        let repeatsDaily: Bool
        var place = Place.open
        var words: [String] = []
        /// The words each finished date of a repeating page was finished with, oldest first.
        var finishedDates: [[String]] = []
    }

    private(set) var pages: [ExpectedPage] = []

    var open: [ExpectedPage] { pages.filter { $0.place == .open } }
    var inTrash: [ExpectedPage] { pages.filter { $0.place == .trash } }

    mutating func apply(_ move: RandomMove) {
        switch move {
        case .add(let title, let repeatsDaily):
            pages.append(ExpectedPage(title: title, repeatsDaily: repeatsDaily))
        case .type(let word, let title):
            change(title) { $0.words.append(word) }
        case .tick(let title):
            change(title) {
                if $0.repeatsDaily { $0.finishedDates.append($0.words) } else { $0.place = .done }
            }
        case .delete(let title):
            change(title) { $0.place = .trash }
        case .undoDelete(let title), .restore(let title):
            change(title) { $0.place = .open }
        case .search, .background, .kill:
            break
        }
    }

    private mutating func change(_ title: String, _ change: (inout ExpectedPage) -> Void) {
        guard let index = pages.firstIndex(where: { $0.title == title }) else {
            preconditionFailure("a move names a page the run never added: \(title)")
        }

        change(&pages[index])
    }
}

/// The moves a seed stands for, all decided before the first is made, so nothing the app does can
/// change what comes next. Only arrays are drawn from: a set's order differs from one process to the next.
struct RandomMoves {
    /// Few enough that every row is on screen without scrolling.
    private static let mostOpen = 6
    private static let mostInTrash = 4

    /// Words the keyboard leaves alone, and none inside another or in how a body is stored.
    private static let words = [
        "cinnamon", "harbor", "lantern", "meadow", "pepper", "velvet", "walnut", "thunder", "blanket", "copper",
    ]
    private static let firstNames = ["Amber", "Coral", "Hazel", "Ivory", "Olive", "Ruby", "Silver", "Violet"]
    private static let lastNames = [
        "badger", "canyon", "dolphin", "falcon", "glacier", "island", "jacket", "kettle", "lemon", "magnet",
        "needle", "orchard", "pebble", "ribbon", "saddle", "teapot", "umbrella", "volcano", "window", "yogurt",
    ]

    private var generator: SplitMix64
    private var expected = ExpectedPages()

    static func planned(seed: UInt64, count: Int) -> [RandomMove] {
        var plan = RandomMoves(generator: SplitMix64(state: seed))
        var moves: [RandomMove] = []
        for _ in 0..<count {
            let move = plan.next(after: moves.last)
            plan.expected.apply(move)
            moves.append(move)
        }

        return moves
    }

    private mutating func next(after last: RandomMove?) -> RandomMove {
        if case .delete(let title) = last, Bool.random(using: &generator) { return .undoDelete(title) }

        let open = expected.open
        let writable = open.filter { $0.words.count < Self.words.count }
        var choices: [RandomMove] = [.background, .kill]
        if open.count < Self.mostOpen {
            choices += [.add(newTitle(), repeatsDaily: false), .add(newTitle(), repeatsDaily: true)]
            if let page = expected.inTrash.randomElement(using: &generator) {
                choices += [.restore(page.title), .restore(page.title)]
            }
        }
        if let page = writable.randomElement(using: &generator),
            let word = Self.words.filter({ !page.words.contains($0) }).randomElement(using: &generator)
        {
            choices += [.type(word, into: page.title), .type(word, into: page.title)]
        }
        if let page = open.randomElement(using: &generator) { choices += [.tick(page.title), .tick(page.title)] }
        if let page = open.randomElement(using: &generator) { choices.append(.search(page.title)) }
        if expected.inTrash.count < Self.mostInTrash, let page = open.randomElement(using: &generator) {
            choices += [.delete(page.title), .delete(page.title)]
        }

        return choices.randomElement(using: &generator)!
    }

    private func newTitle() -> String {
        let number = expected.pages.count
        let (round, first) = (number / Self.firstNames.count, number % Self.firstNames.count)
        precondition(round < Self.lastNames.count, "the page names ran out: use more seeds, not a longer run")

        return "\(Self.firstNames[first]) \(Self.lastNames[round])"
    }
}

/// Swift's own generator can't be given a seed.
private struct SplitMix64: RandomNumberGenerator {
    var state: UInt64

    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var mixed = state
        mixed = (mixed ^ (mixed >> 30)) &* 0xBF58_476D_1CE4_E5B9
        mixed = (mixed ^ (mixed >> 27)) &* 0x94D0_49BB_1331_11EB

        return mixed ^ (mixed >> 31)
    }
}
