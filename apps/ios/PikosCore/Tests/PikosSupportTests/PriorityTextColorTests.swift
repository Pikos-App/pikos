import PikosCore
import XCTest

@testable import PikosSupport

final class PriorityTextColorTests: XCTestCase {
    func testEveryPriorityReadsAsTextOnThePageAndItsChip() {
        let priorities: [Priority] = [.urgent, .high, .medium, .low]
        let grounds = [PikosToken.surfacePrimary, PikosToken.surfaceElevated, PikosToken.surfaceHover]

        for priority in priorities {
            for ground in grounds {
                for isDark in [false, true] {
                    for increased in [false, true] {
                        let text = PikosToken.priorityText(priority).rgba(dark: isDark, increasedContrast: increased)
                        let behind = ground.rgba(dark: isDark, increasedContrast: increased)

                        XCTAssertGreaterThanOrEqual(
                            contrast(text, behind), 4.5,
                            "\(priority), dark \(isDark), increased contrast \(increased)")
                    }
                }
            }
        }
    }

    private func contrast(_ a: UInt32, _ b: UInt32) -> Double {
        let (lighter, darker) = (max(luminance(a), luminance(b)), min(luminance(a), luminance(b)))

        return (lighter + 0.05) / (darker + 0.05)
    }

    private func luminance(_ rgba: UInt32) -> Double {
        let (r, g, b, _) = TokenColor.components(rgba)
        let linear = [r, g, b].map { $0 <= 0.03928 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }

        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    }
}
