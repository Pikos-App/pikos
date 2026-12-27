import PikosSupport
import SwiftUI

/// "Report a bug", and the sheet it opens.
struct BugReportButton: View {
    @State private var isPresented = false

    var body: some View {
        Button {
            isPresented = true
        } label: {
            Label("Report a bug", systemImage: "ladybug")
        }
        .sheet(isPresented: $isPresented) { BugReportSheet() }
    }
}

/// The whole report, on screen before any of it goes anywhere, and the two ways to send it.
private struct BugReportSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    @State private var report = Self.make()
    @State private var isCopied = false
    @State private var hasNoMailApp = false

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section {
                        Button {
                            openURL(report.emailURL) { accepted in hasNoMailApp = !accepted }
                        } label: {
                            Label("Email report", systemImage: "envelope")
                        }
                        Button {
                            UIPasteboard.general.string = report.text
                            isCopied = true
                        } label: {
                            Label(isCopied ? "Copied" : "Copy report", systemImage: isCopied ? "checkmark" : "doc.on.doc")
                        }
                    } footer: {
                        if hasNoMailApp {
                            Text("Couldn't open an email app. Copy the report and send it to \(BugReport.address).")
                        } else {
                            Text(
                                "Say what happened, then send it to \(BugReport.address). Pikos sends nothing by itself, and nothing from your pages is in here."
                            )
                        }
                    }

                    Section {
                        Text(report.text)
                            .font(.caption.monospaced())
                            .textSelection(.enabled)
                    } header: {
                        Text("Report").sectionLabelStyle()
                    }
                }
                .pikosFormRows()
            }
            .navigationTitle("Report a bug")
            .pikosFormStyle()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .keyboardShortcut(.cancelAction)
                }
            }
        }
    }

    private static func make() -> BugReport {
        let device = UIDevice.current
        let runningOn = "Pikos \(AboutSettings.version) on \(device.systemName) \(device.systemVersion)"

        do {
            return BugReport(runningOn: runningOn, breakdowns: try Breakdown.file.read() ?? [])
        } catch {
            return BugReport(runningOn: runningOn, unreadable: error)
        }
    }
}
