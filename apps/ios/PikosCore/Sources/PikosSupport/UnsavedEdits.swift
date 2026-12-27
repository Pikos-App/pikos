import PikosCore

/// What was typed on a page and couldn't be saved, held once the screen it was typed on may be gone,
/// oldest first. The device is most often full, so there is nowhere but memory to hold it.
public struct UnsavedEdits: Equatable {
    public struct Entry: Equatable, Sendable {
        public let pageId: String
        public let edit: PageEdit
    }

    public private(set) var entries: [Entry] = []

    public init() {}

    /// A body is held beside any earlier one, since each merges into what is stored; a title or
    /// subtitle takes the place of the one before it.
    public mutating func hold(_ edit: PageEdit, for pageId: String) {
        saved(edit, for: pageId)
        entries.append(Entry(pageId: pageId, edit: edit))
    }

    /// A title or subtitle was saved, so an older one held for the page must not land over it. A body
    /// held in the same edit stays.
    public mutating func saved(_ edit: PageEdit, for pageId: String) {
        entries = entries.compactMap { entry in
            guard entry.pageId == pageId else { return entry }

            var left = entry.edit
            if edit.title != nil { left.title = nil }
            if edit.subtitle != nil { left.subtitle = nil }
            return left == PageEdit() ? nil : Entry(pageId: pageId, edit: left)
        }
    }

    public mutating func remove(_ entry: Entry) {
        entries.removeAll { $0 == entry }
    }
}
