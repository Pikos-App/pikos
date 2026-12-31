import Testing

@testable import PikosSupport

struct TickMomentTests {
    private func keep(_ held: Set<String>, _ shown: String, _ read: String) -> String {
        HeldRows.keep(held, shown: shown.map(String.init), in: read.map(String.init)) { $0 }.joined()
    }

    @Test func aHeldRowStaysWhereItIsShownWhenTheListIsReadAgain() {
        #expect(keep(["b"], "abc", "ac") == "abc")
        #expect(keep(["a"], "abc", "bc") == "abc")
        #expect(keep(["b", "c"], "abcd", "ad") == "abcd")
    }

    @Test func aHeldRowIsShownOnceWhenTheReadStillHasIt() {
        #expect(keep(["b"], "abc", "acb") == "abc")
    }

    @Test func aHeldRowKeepsItsPlaceAmongRowsThatCameOrWent() {
        #expect(keep(["c"], "abcd", "axd") == "acxd")
        #expect(keep(["b"], "ab", "") == "b")
    }

    @Test func aRowNoLongerHeldIsLeftToTheRead() {
        #expect(keep([], "abc", "ac") == "ac")
    }

    @Test func theRowStaysUntilItsCheckIsDrawnAndTheBoxIsTealUntilTheRowHasGone() {
        #expect(TickMoment.checkStarts + PikosMotion.base <= TickMoment.hold)
        #expect(TickMoment.hold + PikosMotion.base <= TickMoment.settles)
    }

    @Test func theCheckIsReadableOnTheTealInBothThemes() {
        for teal in [PikosToken.interactiveFill.light, PikosToken.interactiveFill.dark] {
            #expect(Contrast.between(0xFFFF_FFFF, teal) >= 4.5)
        }
    }
}
