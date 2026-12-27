import Foundation
import ImageIO
import UniformTypeIdentifiers
import os

private let log = Logger(subsystem: "app.pikos", category: "editor")

/// A photo sized for the page. The web view keeps the bytes of every image in the document, so a page of
/// phone photos at full size holds tens of megabytes. The stored file is never changed: the photo viewer,
/// sync and export use it as it is.
enum PagePhoto {
    /// Wider than any iPhone held upright, and exactly a half or a quarter of an iPhone's upright 12 or
    /// 48 MP photo. ImageIO decodes a JPEG straight to those fractions in a few megabytes, where a
    /// slightly larger size takes tens.
    static let phoneWidth = 1512
    /// The 13-inch iPad held upright.
    static let padWidth = 2064

    /// `nil` when the file is narrow enough already, or isn't a still picture ImageIO can read.
    static func smallerCopy(of file: URL, maxWidth: Int) -> (data: Data, mimeType: String)? {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let size = drawnSize(properties)
        else { return nil }

        let isAnimated = CGImageSourceGetCount(source) > 1
        let isTooWide = size.width > maxWidth
        guard isTooWide, !isAnimated else { return nil }

        // JPEG would fill in see-through parts.
        let hasAlpha = properties[kCGImagePropertyHasAlpha] as? Bool ?? false
        let type = hasAlpha ? UTType.png : UTType.jpeg

        // Limited by width alone: a limit on the longer side would blur a tall screenshot.
        let height = (size.height * maxWidth + size.width - 1) / size.width
        let options: [CFString: Any] = [
            kCGImageDestinationImageMaxPixelSize: max(maxWidth, height),
            kCGImageDestinationLossyCompressionQuality: 0.85,
        ]

        let copy = NSMutableData()
        if let destination = CGImageDestinationCreateWithData(copy, type.identifier as CFString, 1, nil) {
            CGImageDestinationAddImageFromSource(destination, source, 0, options as CFDictionary)
            if CGImageDestinationFinalize(destination) {
                return (copy as Data, hasAlpha ? "image/png" : "image/jpeg")
            }
        }
        log.error("a photo is shown at full size, because \(file.lastPathComponent, privacy: .public) couldn't be made smaller")
        return nil
    }

    /// Width and height the way up the photo is shown. A phone held upright stores its photo on its side,
    /// with a note of which way up it goes.
    private static func drawnSize(_ properties: [CFString: Any]) -> (width: Int, height: Int)? {
        guard let width = properties[kCGImagePropertyPixelWidth] as? Int,
            let height = properties[kCGImagePropertyPixelHeight] as? Int
        else { return nil }

        let orientation = properties[kCGImagePropertyOrientation] as? Int ?? 1
        let isOnItsSide = (5...8).contains(orientation)

        return isOnItsSide ? (height, width) : (width, height)
    }
}
