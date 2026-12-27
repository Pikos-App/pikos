import PhotosUI
import PikosEditorBridge
import PikosSupport
import SwiftUI
import UIKit
import os

/// A picked photo, written into the workspace and put in the document.
///
/// The document stores `assets/<file>`, the form the desktop stores, never an absolute path,
/// which would be wrong after a restore to a new device. JPEG, PNG and GIF are stored as they
/// are; anything else, most often a HEIC, is re-encoded as JPEG so it renders on both apps.
@MainActor
enum PhotoInsert {
    private static let log = Logger(subsystem: "app.pikos", category: "editor")

    /// `pageId` names the page in the log only: the photo goes wherever the editor's caret is.
    static func insert(
        _ item: PhotosPickerItem, into assets: URL, pageId: String, controller: EditorController,
        store: WorkspaceStore
    ) async {
        guard let data = await load(item, pageId: pageId, store: store) else { return }

        do {
            let name: String
            let bytes: Data
            if let ext = AssetName.storableExtension(for: item.supportedContentTypes) {
                name = AssetName.fresh(extension: ext)
                bytes = data
            } else {
                guard let image = UIImage(data: data),
                    let jpeg = image.jpegData(compressionQuality: 0.85)
                else {
                    log.error("a picked photo for \(pageId, privacy: .public) didn't decode: \(item.supportedContentTypes.map(\.identifier), privacy: .public)")
                    store.errorMessage = String(localized: "That image could not be read.")
                    return
                }
                name = AssetName.fresh(extension: "jpg")
                bytes = jpeg
            }
            try bytes.write(to: assets.appendingPathComponent(name), options: .atomic)
            controller.insertImage(assetPath: "assets/\(name)")
        } catch {
            log.error("adding a photo to \(pageId, privacy: .public) failed: \(FailureText.kind(error), privacy: .public)")
            store.failure = FailureNotice(doing: "add the photo", error: error)
        }
    }

    /// A photo kept in iCloud is downloaded here, so a phone that's offline fails at this step. The
    /// picker's own error says only that a representation couldn't be loaded.
    private static func load(_ item: PhotosPickerItem, pageId: String, store: WorkspaceStore) async -> Data? {
        do {
            if let data = try await item.loadTransferable(type: Data.self) { return data }
            log.error("a picked photo for \(pageId, privacy: .public) came with nothing to load")
        } catch {
            log.error(
                "loading a photo for \(pageId, privacy: .public) failed: \(FailureText.kind(error), privacy: .public): \(error.localizedDescription, privacy: .private)"
            )
        }
        store.failure = FailureNotice(
            title: String(localized: "Couldn't add the photo"),
            message: String(
                localized:
                    "The photo couldn't be loaded. If it's kept in iCloud, check your connection, then add it again."))
        return nil
    }
}
