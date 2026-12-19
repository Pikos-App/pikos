import Foundation

/// What the syncing note says where the person is working. An everyday sync says nothing, since
/// one runs every few seconds. One big enough to wait on, after an import, a restore or a first
/// upload, says how much of the send is done, short enough for the Mac's sidebar row; a big fetch
/// alone has no total to measure against, so it says Syncing…, as does a `CatchUp` of any size.
public struct SyncProgress: Equatable, Sendable {
    /// Fewer changes than this say nothing, so an everyday edit or fetch stays quiet.
    static let countedFrom = 100

    /// Empty while there is nothing worth counting.
    public private(set) var text = ""

    public var isCounted: Bool { !text.isEmpty }

    /// A fetch or send is under way. A catch-up is from when it's asked for until it's done, since
    /// joining and the sends before its fetch each report a status of their own.
    public private(set) var isUnderWay = false

    /// The most changes waiting to send since the queue was last empty, which is what the ones
    /// sent so far count toward. It outlives a single send, since a big queue goes out over several.
    private var sendTotal = 0

    public init() {}

    public mutating func update(_ status: SyncStatus?, toSend: Int, isCatchingUp: Bool = false) {
        sendTotal = toSend == 0 ? 0 : max(sendTotal, toSend)
        let canSync = status.map { !$0.isStopped } ?? false
        let isWaitedOn = isCatchingUp && canSync
        let received: Int
        if case .syncing(let count) = status {
            received = count
            isUnderWay = true
        } else {
            received = 0
            isUnderWay = isWaitedOn
        }

        text = Self.text(sent: sendTotal - toSend, of: sendTotal, received: received, isWaitedOn: isWaitedOn)
    }

    private static func text(sent: Int, of total: Int, received: Int, isWaitedOn: Bool) -> String {
        let isSendingMany = total >= countedFrom
        let isReceivingMany = received >= countedFrom

        if isSendingMany {
            return "Syncing \(sent * 100 / total)%"
        }

        return isReceivingMany || isWaitedOn ? "Syncing…" : ""
    }
}
