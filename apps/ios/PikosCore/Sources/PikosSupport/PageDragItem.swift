import Foundation
import UniformTypeIdentifiers

/// What a dragged page carries: its id for Pikos's own drop targets, and for every other app its
/// title with a link back.
public enum PageDragItem {
    /// Declared in the app's Info.plist, from `project.yml`.
    public static let type = UTType(exportedAs: "app.pikos.page", conformingTo: .data)

    public static func provider(pageId: String, title: String) -> NSItemProvider {
        let provider = NSItemProvider()

        provider.registerDataRepresentation(for: type, visibility: .ownProcess) { complete in
            complete(Data(pageId.utf8), nil)
            return nil
        }

        let shownTitle = title.isEmpty ? String(localized: "Untitled") : title
        provider.registerObject("\(shownTitle)\npikos://page/\(pageId)" as NSString, visibility: .all)

        return provider
    }

    /// Calls back with nil when the item isn't a page this app lifted.
    public static func loadPageId(
        from provider: NSItemProvider, then deliver: @escaping @Sendable (String?) -> Void
    ) {
        _ = provider.loadDataRepresentation(for: type) { data, _ in
            deliver(data.flatMap { String(data: $0, encoding: .utf8) })
        }
    }
}
