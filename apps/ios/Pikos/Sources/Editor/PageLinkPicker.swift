import PikosCore
import PikosEditorBridge
import PikosSupport
import SwiftUI

/// The pages that match what is typed after `[[`, over the keyboard in the formatting bar's place so
/// the writer keeps typing to narrow them.
struct PageLinkPicker: View {
    let link: EditorBridge.IncomingPageLinkTypedPayload
    /// The page being written, which is never offered. Nil for one not added yet.
    let openPageId: String?
    let controller: EditorController
    /// Asked for when the link button's writer wants an address, once the `[[` it typed is gone.
    let onWebAddress: () -> Void

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(\.verticalSizeClass) private var verticalSizeClass

    /// Nil until the first read lands.
    @State private var targets: [PageLinkTarget]?
    @State private var rowsHeight: CGFloat = 0

    /// The index needs two characters, so one goes on showing the recent pages.
    private static let shortestSearch = 2

    /// About three pages and part of a fourth, or one and part of the next on a phone on its side,
    /// where the keyboard leaves little of the page.
    private var tallest: CGFloat { verticalSizeClass == .compact ? 72 : 190 }

    private var words: String { link.query.trimmingCharacters(in: .whitespaces) }
    private var isSearching: Bool { words.count >= Self.shortestSearch }

    private var heading: String {
        let hasNoMatch = isSearching && targets?.isEmpty == true
        return hasNoMatch ? String(localized: "No pages found") : String(localized: "Link to a page")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                Text(heading)
                    .sectionLabelStyle()
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                if link.isBegun {
                    Button("Web address") {
                        controller.closePageLink()
                        onWebAddress()
                    }
                    .font(.pkUI)
                    .foregroundStyle(.textAction)
                    .buttonStyle(.plain)
                    .fixedSize()
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(sideRoom: 8)
                }
                Button(action: controller.closePageLink) {
                    Image(systemName: "xmark")
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .foregroundStyle(.textSecondary)
                .accessibilityLabel("Close page links")
            }
            .padding(.leading, 20)
            .padding(.trailing, 4)
            // Its parts share one line: past this size the button pushes the heading off it.
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)

            ScrollView {
                VStack(spacing: 0) {
                    ForEach(targets ?? []) { row($0) }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { rowsHeight = $0 }
            }
            .frame(height: min(rowsHeight, tallest))
        }
        .task(id: words) { await find() }
        .onChange(of: heading, initial: true) {
            AccessibilityNotification.Announcement(heading).post()
        }
    }

    private func row(_ target: PageLinkTarget) -> some View {
        Button {
            controller.insertPageLink(pageId: target.id, title: target.title)
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(target.title.isEmpty ? String(localized: "Untitled") : target.title)
                    .font(.pkBody)
                    .foregroundStyle(.textPrimary)
                if !target.detail.isEmpty {
                    Text(target.detail)
                        .font(.pkBodySm)
                        .foregroundStyle(.textTertiary)
                }
            }
            .lineLimit(1)
            .padding(.horizontal, 20)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableRowStyle())
    }

    private func find() async {
        guard isSearching else {
            let recent = await store.recentPages(limit: UInt32(PageLinkTarget.limit + 1))
            guard !Task.isCancelled else { return }

            let others = recent.filter { $0.id != openPageId }.prefix(PageLinkTarget.limit)
            targets = others.map { target(PageFacts($0)) }
            return
        }

        // Debounced by cancellation: each keystroke cancels the previous run.
        try? await Task.sleep(for: .milliseconds(100))
        guard !Task.isCancelled else { return }

        let found = await store.search(words, includeCompleted: true)
        guard let found, !Task.isCancelled else { return }

        targets = PageLinkTarget.linkable(found.hits, from: openPageId).map { target(PageFacts($0)) }
    }

    private func target(_ page: PageFacts) -> PageLinkTarget {
        PageLinkTarget(
            id: page.id, title: page.title,
            detail: [
                store.folders.first { $0.id == page.folderId }?.name,
                page.scheduledStart.map { RowDate(start: $0, end: page.scheduledEnd).text(today: route.today) },
                PagePriority(stored: page.priority)?.name,
                page.tags.map { "#\($0)" }.joined(separator: " "),
            ])
    }
}
