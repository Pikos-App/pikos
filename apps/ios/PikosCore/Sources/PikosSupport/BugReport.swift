import Foundation

/// What a person emails or copies to report a bug: the questions to answer, then what this phone
/// knows, which holds nothing from their pages.
public struct BugReport: Equatable, Sendable {
    public static let address = "hello@pikos.app"

    public let text: String

    /// `runningOn` names this build, system and device.
    public init(runningOn: String, breakdowns: [Breakdown]) {
        self.init(runningOn: runningOn, history: Self.describe(breakdowns))
    }

    /// For when what was kept can't be read, so the report says that rather than that nothing happened.
    public init(runningOn: String, unreadable error: Error) {
        self.init(runningOn: runningOn, history: "Crashes and freezes: couldn't be read, \(FailureText.kind(error))")
    }

    private init(runningOn: String, history: String) {
        text = """
            What happened:


            Steps to reproduce:
            1.

            What I expected:


            \(runningOn)

            \(history)
            """
    }

    public var emailURL: URL {
        var components = URLComponents()
        components.scheme = "mailto"
        components.path = Self.address
        components.queryItems = [
            URLQueryItem(name: "subject", value: "Bug report: "), URLQueryItem(name: "body", value: text),
        ]
        // Some mail apps read a plus as a space, and every frame has one.
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")

        return components.url!
    }

    private static func describe(_ breakdowns: [Breakdown]) -> String {
        if breakdowns.isEmpty { return "Crashes and freezes: none recorded" }

        return breakdowns.map { breakdown in
            let heading = "\(breakdown.kind == .crash ? "Crashed" : "Froze") \(breakdown.at.formatted(.iso8601))"
            let frames = breakdown.frames.isEmpty ? ["no call stack"] : breakdown.frames

            return ([heading, breakdown.ranOn, breakdown.reason] + frames.map { "  \($0)" }).joined(separator: "\n")
        }
        .joined(separator: "\n\n")
    }
}
