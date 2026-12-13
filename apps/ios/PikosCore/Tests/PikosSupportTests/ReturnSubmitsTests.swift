import SwiftUI
import Testing

@testable import PikosSupport

@Suite("Return in a field that wraps")
@MainActor
struct ReturnSubmitsTests {
    private final class Field {
        var text: String
        var submits = 0

        init(_ text: String) { self.text = text }

        @MainActor
        func type(_ typed: String) {
            Binding(get: { self.text }, set: { self.text = $0 })
                .returnSubmits { self.submits += 1 }
                .wrappedValue = typed
        }
    }

    @Test("Return submits and leaves the text as it was", arguments: ["Errands\n", "Err\nands", "\nErrands"])
    func returnSubmits(typed: String) {
        let field = Field("Errands")
        field.type(typed)
        #expect(field.text == "Errands")
        #expect(field.submits == 1)
    }

    @Test("typing doesn't submit, and keeps its spaces")
    func typing() {
        let field = Field("Errands")
        field.type("Errands  for ")
        #expect(field.text == "Errands  for ")
        #expect(field.submits == 0)
    }

    @Test("pasted lines become one")
    func paste() {
        let field = Field("")
        field.type("Milk\r\nEggs\n\nBread\n")
        #expect(field.text == "Milk Eggs Bread")
    }
}
