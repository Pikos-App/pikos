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
        do {
            guard let data = try await item.loadTransferable(type: Data.self) else { return }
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
}
