import Foundation
import PikosCore

extension WorkspaceError {
    /// What the person reads, never a foreign error's own text. The generated `errorDescription`
    /// prints the Swift type and case around it, and being declared on the enum it can't be
    /// replaced from here.
    public var userMessage: String {
        switch self {
        case .Open(let message, _, _), .Damaged(let message, _, _), .Database(let message, _, _), .Network(let message, _), .OutOfSpace(let message, _),
            .Refused(let message):
            return message
        case .InvalidInput:
            return String(
                localized: "Pikos couldn't use what it was given. Try again, and if it keeps happening, report a bug from Settings › About.")
        case .MadeByAnotherBuild:
            return String(localized: "This workspace was made by a test build of Pikos that this one can't read.")
        case .NotFound(let entity, _):
            return String(localized: "That \(entity) no longer exists.")
        case .ReadOnly:
            return String(localized: "This workspace was opened read-only, so nothing can be changed.")
        case .TooNew:
            return String(localized: "This workspace was saved by a newer version of Pikos. Update Pikos to open it.")
        }
    }

    /// The failure's own text, for a log line kept private: it can quote what the person wrote.
    public var detail: String {
        switch self {
        case .Open(_, _, let detail), .Damaged(_, _, let detail), .Database(_, _, let detail), .Network(_, let detail),
            .OutOfSpace(_, let detail):
            return detail
        case .InvalidInput(let message), .Refused(let message), .MadeByAnotherBuild(let message):
            return message
        case .NotFound(let entity, let id):
            return "\(entity) \(id)"
        case .ReadOnly, .TooNew:
            return userMessage
        }
    }

    /// The case's name, and the cause where the workspace gave one, which says how it failed without anything the message quotes.
    public var kind: String {
        switch self {
        case .Open(_, let cause, _): "Open \(cause)"
        case .Damaged(_, let cause, _): "Damaged \(cause)"
        case .NotFound: "NotFound"
        case .Database(_, let cause, _): "Database \(cause)"
        case .ReadOnly: "ReadOnly"
        case .InvalidInput: "InvalidInput"
        case .Refused: "Refused"
        case .Network: "Network"
        case .OutOfSpace: "OutOfSpace"
        case .MadeByAnotherBuild: "MadeByAnotherBuild"
        case .TooNew: "TooNew"
        }
    }
}

public enum FailureText {
    /// What the person reads for any error: a workspace error's own message, or the system's. The
    /// system names the file and the disk when there's no room, neither of which means anything here.
    public static func message(_ error: Error) -> String {
        if let error = error as? WorkspaceError { return error.userMessage }
        if isOutOfSpace(error) { return String(localized: "This device is out of space. Free some up, then try again.") }
        return error.localizedDescription
    }

    private static func isOutOfSpace(_ error: Error) -> Bool {
        if (error as? CocoaError)?.code == .fileWriteOutOfSpace || (error as? POSIXError)?.code == .ENOSPC { return true }

        let underlying = (error as NSError).userInfo[NSUnderlyingErrorKey] as? Error
        return underlying.map(isOutOfSpace) ?? false
    }

    /// The error's own text, for a log line that stays private.
    public static func detail(_ error: Error) -> String {
        if let error = error as? WorkspaceError { return error.detail }
        return error.localizedDescription
    }

    /// How it failed, for a log line that can be public: the kind without the message.
    public static func kind(_ error: Error) -> String {
        if let error = error as? WorkspaceError { return "WorkspaceError.\(error.kind)" }
        let ns = error as NSError
        return "\(ns.domain) \(ns.code)"
    }
}

/// An alert about something that failed: what was being done, then why.
public struct FailureNotice: Equatable, Sendable {
    public let title: String
    public let message: String

    public init(title: String, message: String) {
        self.title = title
        self.message = message
    }

    /// `doing` completes "Couldn't …", such as "save the page".
    public init(doing: String, error: Error) {
        self.init(title: String(localized: "Couldn't \(doing)"), message: FailureText.message(error))
    }
}
