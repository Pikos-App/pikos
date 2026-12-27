import Foundation

/// A crash or freeze of an earlier run, cut down from what iOS says about it to what can't hold
/// anything a page does: codes, builds and places in the program.
public struct Breakdown: Codable, Equatable, Sendable {
    public static let file = KeptFile<[Breakdown]>(name: "breakdowns.json")

    static let keptCount = 3
    static let frameLimit = 40

    public enum Kind: String, Codable, Sendable {
        case crash, freeze
    }

    public let kind: Kind
    public let at: Date
    /// The app, system and device it happened on, which can all have changed by the time it's reported.
    public let ranOn: String
    public let reason: String
    /// Each a binary's name and an offset into it, for the build's symbols to turn into a function.
    public let frames: [String]

    public init(kind: Kind, at: Date, ranOn: String, reason: String, frames: [String]) {
        self.kind = kind
        self.at = at
        self.ranOn = ranOn
        self.reason = reason
        self.frames = frames
    }

    /// Adds these to the ones kept, newest first. iOS can hand over the same one at more than one launch.
    public static func keep(_ new: [Breakdown], in container: URL? = nil) throws {
        let kept = try file.read(in: container) ?? []
        let unseen = new.filter { !kept.contains($0) }
        guard !unseen.isEmpty else { return }

        let newestFirst = (unseen + kept).sorted { $0.at > $1.at }
        try file.save(Array(newestFirst.prefix(keptCount)), in: container)
    }

    /// `termination` keeps only its namespace and code, since the rest is free text. An exception's
    /// message is not taken at all: it can quote what the person wrote.
    public static func crashReason(
        exceptionType: Int?, exceptionCode: Int?, signal: Int?, termination: String?, exceptionName: String?
    ) -> String {
        let terminationCode = termination?.firstMatch(of: #/Namespace \w+, Code \w+/#).map { String($0.output) }
        let parts = [
            exceptionName,
            exceptionType.map { "exception \($0)" },
            exceptionCode.map { "code \($0)" },
            signal.map { "signal \($0)" },
            terminationCode,
        ]

        return parts.compactMap { $0 }.joined(separator: ", ")
    }

    /// The frames of the thread at fault, from the JSON iOS describes a call stack with. Where a
    /// freeze's samples branch, the way most of them went.
    public static func frames(fromCallStackTree json: Data) throws -> [String] {
        let tree = try JSONDecoder().decode(CallStackTree.self, from: json)
        let stack = tree.callStacks.first { $0.threadAttributed == true } ?? tree.callStacks.first

        var frames: [String] = []
        var siblings = stack?.callStackRootFrames ?? []
        while frames.count < frameLimit,
            let frame = siblings.max(by: { ($0.sampleCount ?? 0) < ($1.sampleCount ?? 0) })
        {
            frames.append("\(frame.binaryName ?? "?") +\(frame.offsetIntoBinaryTextSegment ?? 0)")
            siblings = frame.subFrames ?? []
        }

        return frames
    }

    private struct CallStackTree: Decodable {
        let callStacks: [Stack]

        struct Stack: Decodable {
            let threadAttributed: Bool?
            let callStackRootFrames: [Frame]
        }

        struct Frame: Decodable {
            let binaryName: String?
            let offsetIntoBinaryTextSegment: Int?
            let sampleCount: Int?
            let subFrames: [Frame]?
        }
    }
}
