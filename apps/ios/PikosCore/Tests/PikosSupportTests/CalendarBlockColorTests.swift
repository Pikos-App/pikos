import PikosCore
import XCTest

@testable import PikosSupport

final class CalendarBlockColorTests: XCTestCase {
    // qa: IOS-212
    func testABlocksTimeReadsOnEveryColorAFolderCanHave() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let workspace = try await Workspace.open(path: directory.appendingPathComponent("pikos.db").path)
        let palette = try workspace.paletteColors().map { color in
            (color.label, try XCTUnwrap(UInt32(color.value.dropFirst(), radix: 16)) << 8 | 0xFF)
        }
        XCTAssertFalse(palette.isEmpty)

        for (name, tint) in palette + [("no folder", PikosToken.folderNone.light)] {
            for isDark in [false, true] {
                for increased in [false, true] {
                    let page = PikosToken.surfacePrimary.rgba(dark: isDark, increasedContrast: increased)
                    let text = CalendarBlockColor.detail.rgba(dark: isDark, increasedContrast: increased)

                    XCTAssertGreaterThanOrEqual(
                        Contrast.between(text, blend(tint, over: page)), 4.5,
                        "\(name), dark \(isDark), increased contrast \(increased)")
                }
            }
        }
    }

    private func blend(_ tint: UInt32, over ground: UInt32) -> UInt32 {
        [24, 16, 8].reduce(0xFF) { blended, shift in
            let (top, bottom) = (Double((tint >> shift) & 0xFF), Double((ground >> shift) & 0xFF))
            let channel = top * CalendarBlockColor.tintOpacity + bottom * (1 - CalendarBlockColor.tintOpacity)

            return blended | UInt32(channel.rounded()) << shift
        }
    }
}
