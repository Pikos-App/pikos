/// How long the app keeps a person waiting, held until it's written as one line per action. The
/// lines are the Mac's (`apps/desktop/src/shared/timings.ts`), so one script reads both logs.
public struct Timings: Sendable {
    public enum Action: String, Sendable {
        case openPikos = "open Pikos"
        case switchView = "switch view"
        case openPage = "open page"
        case savePage = "save page"
        case search
        /// From asking for a new page to a line that takes its first letter.
        case startPage = "start a page"
        case quickAdd = "add with Quick Add"
        case calendarSync = "calendar sync"

        /// Milliseconds past which a wait is written as it happens.
        var limit: Int {
            switch self {
            case .openPikos, .startPage: 1000
            case .calendarSync: 5000
            default: 100
            }
        }
    }

    private var waits: [(action: Action, ms: [Int])] = []
    private var saidSlow: Set<Action> = []

    public init() {}

    /// The line to write now, for an action's first slow wait since the last `takeLines`.
    public mutating func add(_ action: Action, ms: Int) -> String? {
        if let index = waits.firstIndex(where: { $0.action == action }) {
            waits[index].ms.append(ms)
        } else {
            waits.append((action, [ms]))
        }

        let isFirstSlow = ms > action.limit && saidSlow.insert(action).inserted
        return isFirstSlow ? "slow: \(action.rawValue) \(ms) ms" : nil
    }

    public mutating func takeLines() -> [String] {
        let lines = waits.map { wait in
            "took \(wait.action.rawValue) \(wait.ms.map(String.init).joined(separator: " ")) ms"
        }
        self = Timings()

        return lines
    }
}
