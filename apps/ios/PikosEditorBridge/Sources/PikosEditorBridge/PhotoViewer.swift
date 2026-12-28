#if canImport(UIKit)

import ImageIO
import QuickLook
import UIKit
import WebKit
import os

private let log = Logger(subsystem: "app.pikos", category: "editor")

/// A photo from the page in iOS's own viewer, which grows out of the photo's place in the document and
/// goes back there. The viewer brings the zoom, the swipe down to close, and share and save.
@MainActor
final class PhotoViewer: NSObject, QLPreviewControllerDataSource, @preconcurrency QLPreviewControllerDelegate {
    /// The viewer animates from a view, and a photo in the document isn't one, so a copy of it lies over
    /// its place while the viewer is open.
    private let standIn: UIImageView
    /// The stylesheet's, for an image in the document.
    private static let cornerRadius: CGFloat = 6
    private let item: Item
    private let onClosed: () -> Void

    /// `place` is the photo's, in the document's coordinates.
    init(file: URL, title: String, place: CGRect, onClosed: @escaping () -> Void) {
        self.item = Item(file: file, title: title)
        self.onClosed = onClosed
        standIn = UIImageView(frame: place)
        super.init()
    }

    /// False when there is nothing on screen to open it over.
    func open(over webView: WKWebView) -> Bool {
        guard let presenter = webView.nearestViewController else { return false }

        standIn.image = Self.image(at: item.file, filling: standIn.bounds.size, scale: webView.traitCollection.displayScale)
        standIn.layer.cornerRadius = Self.cornerRadius
        standIn.clipsToBounds = true
        standIn.isAccessibilityElement = false
        webView.scrollView.addSubview(standIn)

        let controller = QLPreviewController()
        controller.dataSource = self
        controller.delegate = self
        presenter.present(controller, animated: true)
        return true
    }

    /// Decoded no larger than it's drawn: a phone's photo at full size takes tens of megabytes.
    private static func image(at file: URL, filling size: CGSize, scale: CGFloat) -> UIImage? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: max(size.width, size.height) * scale,
        ]
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
            let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else {
            log.error("a photo opens without growing from the page, because \(file.lastPathComponent, privacy: .public) didn't decode")
            return nil
        }
        return UIImage(cgImage: image)
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem { item }

    func previewController(_ controller: QLPreviewController, transitionViewFor item: any QLPreviewItem) -> UIView? {
        standIn.image == nil ? nil : standIn
    }

    func previewControllerDidDismiss(_ controller: QLPreviewController) {
        standIn.removeFromSuperview()
        onClosed()
    }

    private final class Item: NSObject, QLPreviewItem {
        let file: URL
        let previewItemURL: URL?
        let previewItemTitle: String?

        init(file: URL, title: String) {
            self.file = file
            previewItemURL = file
            previewItemTitle = title
        }
    }
}

extension UIView {
    fileprivate var nearestViewController: UIViewController? {
        var responder: UIResponder? = self
        while let current = responder {
            if let controller = current as? UIViewController { return controller }
            responder = current.next
        }
        return nil
    }
}

#endif
