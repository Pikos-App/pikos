import XCTest

@testable import PikosSupport

final class TokenColorTests: XCTestCase {
    func testATokenWithContrastValuesUsesThemOnlyUnderIncreaseContrast() {
        let token = PikosToken.borderControl

        XCTAssertEqual(token.rgba(dark: false, increasedContrast: false), token.light)
        XCTAssertEqual(token.rgba(dark: true, increasedContrast: false), token.dark)
        XCTAssertEqual(token.rgba(dark: false, increasedContrast: true), 0x7A7975FF)
        XCTAssertEqual(token.rgba(dark: true, increasedContrast: true), 0xA3A29DFF)
    }

    func testATokenWithoutContrastValuesKeepsItsOwn() {
        let token = PikosToken.textPrimary

        XCTAssertEqual(token.rgba(dark: false, increasedContrast: true), token.light)
        XCTAssertEqual(token.rgba(dark: true, increasedContrast: true), token.dark)
    }
}
