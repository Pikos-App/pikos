#if DEBUG
    import PikosSupport
    import SwiftUI
    import UniformTypeIdentifiers

    /// Save to Pikos's own sheet over a sample share, since a test can only reach the real one through
    /// Safari. Launched with `-PikosShareGallery <share>`, one of `link`, `text`, `mixed`, `long` and
    /// `unreadable`. What it saves is left for the app as the real sheet leaves it.
    struct ShareGallery: View {
        static var requestedShare: String? { UserDefaults.standard.string(forKey: "PikosShareGallery") }

        let share: String
        @State private var isOpen = true

        var body: some View {
            Text(isOpen ? "Sharing" : "Closed")
                .sheet(isPresented: $isOpen) {
                    ShareSheetView(
                        asked: .now,
                        load: { try await SharedContent.read([sample]) },
                        onSaved: { isOpen = false },
                        onCancel: { isOpen = false })
                }
        }

        private var sample: NSExtensionItem {
            let item = NSExtensionItem()
            switch share {
            case "text":
                item.attachments = [Self.text("Flour\nWater, a little warm\nSalt")]
            case "mixed":
                item.attributedContentText = NSAttributedString(string: "How to bake bread")
                item.attachments = [Self.link, Self.photo]
            case "long":
                item.attributedContentText = NSAttributedString(
                    string: String(repeating: "Knead the dough until it springs back. ", count: 12))
                item.attachments = [Self.link]
            case "unreadable":
                item.attachments = [Self.unreadable]
            default:
                item.attributedContentText = NSAttributedString(string: "How to bake bread")
                item.attachments = [Self.link]
            }

            return item
        }

        private static var link: NSItemProvider {
            NSItemProvider(object: URL(string: "https://example.com/bread")! as NSURL)
        }

        private static var photo: NSItemProvider {
            NSItemProvider(item: Data() as NSData, typeIdentifier: UTType.jpeg.identifier)
        }

        private static var unreadable: NSItemProvider {
            let provider = NSItemProvider()
            provider.registerDataRepresentation(
                forTypeIdentifier: UTType.plainText.identifier, visibility: .all
            ) { completion in
                completion(nil, CocoaError(.fileReadUnknown))
                return nil
            }

            return provider
        }

        private static func text(_ text: String) -> NSItemProvider {
            NSItemProvider(item: text as NSString, typeIdentifier: UTType.plainText.identifier)
        }
    }
#endif
