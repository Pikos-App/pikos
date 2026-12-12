import Foundation
import OSLog
import PikosSupport
import UniformTypeIdentifiers

/// What another app handed the share sheet, read into an item Pikos can keep.
struct SharedContent {
    let item: SharedItem
    /// Something came along that isn't kept, like a photo or an attachment that couldn't be read.
    let leavesSomethingOut: Bool

    private static let log = Logger(subsystem: "app.pikos", category: "share")

    /// Throws only when an attachment failed and nothing else came with it.
    @MainActor
    static func read(_ items: [NSExtensionItem]) async throws -> SharedContent {
        let caption = items.compactMap { $0.attributedContentText?.string }.joined(separator: "\n")
        var link: URL?
        var texts: [String] = []
        var leavesSomethingOut = false
        var failure: Error?

        for provider in items.flatMap({ $0.attachments ?? [] }) {
            let isFile = provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier)
            let isLink = !isFile && provider.hasItemConformingToTypeIdentifier(UTType.url.identifier)
            let isPlainText = provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier)
            let isCaptionedText = provider.hasItemConformingToTypeIdentifier(UTType.text.identifier) && !caption.isEmpty

            do {
                if isLink, link == nil {
                    link = try await loadLink(from: provider)
                } else if isPlainText {
                    texts.append(try await loadText(from: provider))
                } else if !isCaptionedText {
                    leavesSomethingOut = true
                }
            } catch {
                log.error("couldn't read an attachment: \(FailureText.kind(error), privacy: .public)")
                leavesSomethingOut = true
                failure = error
            }
        }

        let item = SharedItem(link: link, texts: texts, caption: caption)
        if let failure, item.isEmpty { throw failure }

        return SharedContent(item: item, leavesSomethingOut: leavesSomethingOut)
    }

    @MainActor
    private static func loadLink(from provider: NSItemProvider) async throws -> URL? {
        try await withCheckedThrowingContinuation { continuation in
            _ = provider.loadObject(ofClass: URL.self) { url, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume(returning: url)
                }
            }
        }
    }

    /// Through `loadItem`, since `loadObject` refuses the archived string Safari sends for a
    /// selection. The text arrives as a string, as its bytes, or as a file holding it.
    @MainActor
    private static func loadText(from provider: NSItemProvider) async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) { value, error in
                continuation.resume(
                    with: Result {
                        if let error { throw error }

                        switch value {
                        case let text as String: return text
                        case let data as Data: return String(decoding: data, as: UTF8.self)
                        case let file as URL: return try String(contentsOf: file, encoding: .utf8)
                        default: throw CocoaError(.fileReadUnknown)
                        }
                    })
            }
        }
    }
}
