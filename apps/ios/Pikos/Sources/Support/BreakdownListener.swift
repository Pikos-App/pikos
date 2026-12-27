import MetricKit
import PikosSupport
import os

/// Keeps what iOS tells this app about its own crashes and freezes, on this device, for the next bug
/// report. iOS hands them over at a later launch, on a phone only: a simulator never gets one.
final class BreakdownListener: NSObject, MXMetricManagerSubscriber {
    private static let log = Logger(subsystem: "app.pikos", category: "breakdowns")

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        let breakdowns = payloads.flatMap { payload in
            let crashes = (payload.crashDiagnostics ?? []).map { crash in
                Breakdown(
                    kind: .crash, at: payload.timeStampEnd, ranOn: Self.ranOn(crash),
                    reason: Breakdown.crashReason(
                        exceptionType: crash.exceptionType?.intValue, exceptionCode: crash.exceptionCode?.intValue,
                        signal: crash.signal?.intValue, termination: crash.terminationReason,
                        exceptionName: crash.exceptionReason?.exceptionName),
                    frames: Self.frames(crash.callStackTree))
            }
            let freezes = (payload.hangDiagnostics ?? []).map { hang in
                Breakdown(
                    kind: .freeze, at: payload.timeStampEnd, ranOn: Self.ranOn(hang),
                    reason: String(format: "for %.1f seconds", hang.hangDuration.converted(to: .seconds).value),
                    frames: Self.frames(hang.callStackTree))
            }

            return crashes + freezes
        }

        do {
            try Breakdown.keep(breakdowns)
        } catch {
            Self.log.error("couldn't keep a crash or freeze: \(FailureText.kind(error), privacy: .public)")
        }
    }

    private static func ranOn(_ diagnostic: MXDiagnostic) -> String {
        let about = diagnostic.metaData

        return
            "Pikos \(diagnostic.applicationVersion) (\(about.applicationBuildVersion)) on \(about.osVersion), \(about.deviceType)"
    }

    private static func frames(_ tree: MXCallStackTree) -> [String] {
        do {
            return try Breakdown.frames(fromCallStackTree: tree.jsonRepresentation())
        } catch {
            log.error("couldn't read a call stack: \(FailureText.kind(error), privacy: .public)")
            return []
        }
    }
}
