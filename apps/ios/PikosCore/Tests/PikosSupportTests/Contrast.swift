import Foundation

@testable import PikosSupport

enum Contrast {
    static func between(_ a: UInt32, _ b: UInt32) -> Double {
        let (lighter, darker) = (max(luminance(a), luminance(b)), min(luminance(a), luminance(b)))

        return (lighter + 0.05) / (darker + 0.05)
    }

    private static func luminance(_ rgba: UInt32) -> Double {
        let (r, g, b, _) = TokenColor.components(rgba)
        let linear = [r, g, b].map { $0 <= 0.03928 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }

        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    }
}
