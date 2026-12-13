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
                            Contrast.between(text, behind), 4.5,
                            "\(priority), dark \(isDark), increased contrast \(increased)")
                    }
                }
            }
        }
    }
}
