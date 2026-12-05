import Foundation

/// What the syncing note says where the person is working. An everyday sync reads as "Syncing…";
/// one big enough to wait on, after an import, a restore or a first upload, counts what has moved.
public struct SyncProgress: Equatable, Sendable {
    /// Fewer changes than this read as "Syncing…", so an everyday edit or fetch stays quiet.
    static let countedFrom = 100

    public private(set) var text = "Syncing…"

    /// The most changes waiting to send since the queue was last empty, which is what the ones
    /// sent so far count toward. It outlives a single send, since a big queue goes out over several.
    private var sendTotal = 0

    public init() {}

    public mutating func update(_ status: SyncStatus?, toSend: Int) {
        sendTotal = toSend == 0 ? 0 : max(sendTotal, toSend)
        let received: Int
        if case .syncing(let count) = status {
            received = count
        } else {
            received = 0
        }

        text = Self.text(sent: sendTotal - toSend, of: sendTotal, received: received)
    }

    private static func text(sent: Int, of total: Int, received: Int) -> String {
        let sending = "Sending \(sent.formatted()) of \(total.formatted()) changes"
        let isSendingMany = total >= countedFrom
        let isReceivingMany = received >= countedFrom

        return switch (isSendingMany, isReceivingMany) {
        case (true, true): "\(sending), \(received.formatted()) received…"
        case (true, false): "\(sending)…"
        case (false, true): "Received \(received.formatted()) changes…"
        case (false, false): "Syncing…"
        }
    }
}
