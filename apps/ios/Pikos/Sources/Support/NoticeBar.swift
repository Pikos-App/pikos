import SwiftUI

/// The bar that says what just happened, and offers the way back, drawn from
/// `WorkspaceStore.notice` over the bottom of whichever screen is up.
struct NoticeBar: View {
    let notice: WorkspaceStore.Notice
    let onDismiss: () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.noticeWaits) private var waits

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 18, style: .continuous)
        let stacksUndo = typeSize.isAccessibilitySize
        let layout =
            stacksUndo
            // The room Undo's touch target reaches up by, so it stays off the message's last line.
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 14)) : AnyLayout(HStackLayout(spacing: 12))

        layout {
            Text(notice.message)
                .font(.pkBodySm)
                .foregroundStyle(.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let action = notice.action {
                Button {
                    Task {
                        await action.perform()
                        onDismiss()
                    }
                } label: {
                    Text(action.title).touchTargetLabel()
                }
                .touchTargetControl()
                .font(.system(.subheadline, weight: .semibold))
                .foregroundStyle(.textAction)
                .buttonStyle(.borderless)
            }
            if waits || notice.onClose != nil {
                Button {
                    notice.onClose?()
                    onDismiss()
                } label: {
                    Text("Close").touchTargetLabel()
                }
                .touchTargetControl()
                .font(.system(.subheadline, weight: .semibold))
                .foregroundStyle(.textSecondary)
                .buttonStyle(.borderless)
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 13)
        // Glass alone leaves the row underneath readable behind the notice's own words.
        .background(.surfaceElevated.opacity(0.9), in: shape)
        .floatingSurface(in: shape)
        .transition(.opacity)
        .accessibilityElement(children: .contain)
    }
}

private extension EnvironmentValues {
    /// A notice stays until it's used or closed: reaching Undo by swiping or scanning can take longer
    /// than the countdown. A debug build takes `PIKOS_NOTICE_WAITS`, since no test can turn either on.
    var noticeWaits: Bool {
        #if DEBUG
            if ProcessInfo.processInfo.environment["PIKOS_NOTICE_WAITS"] == "1" { return true }
        #endif

        return accessibilityVoiceOverEnabled || accessibilitySwitchControlEnabled
    }
}

extension View {
    /// Show the store's current notice over this page while it is the one in front.
    func noticeOverlay(onPage id: String) -> some View {
        modifier(BottomChrome(host: .page(id)) { EmptyView() })
    }

    /// Show the store's current notice over this search while it is the one in front.
    func noticeOverlay(onSearch draft: Route.SearchDraft) -> some View {
        modifier(BottomChrome(host: .search(draft)) { EmptyView() })
    }

    /// Show the store's current notice over a sheet that says what it did, and covers every screen's.
    func sheetNotice() -> some View {
        modifier(BottomChrome(host: .sheet) { EmptyView() })
    }

    /// The shell's floating bar and its notice, laid out together so the notice sits above the bar
    /// instead of covering it.
    func bottomChrome<Floating: View>(@ViewBuilder floating: @escaping () -> Floating) -> some View {
        modifier(BottomChrome(host: .shell, floating: floating))
    }

    /// Announce each notice and clear it when its time is up.
    func noticeLifetime() -> some View {
        modifier(NoticeLifetime())
    }
}

/// Where a notice can be drawn.
private enum NoticeHost {
    case shell
    case page(String)
    case search(Route.SearchDraft)
    /// The folder manager or the trash, which are never up together.
    case sheet

    /// A covered host stays alive, and on an iPad in view, so without this the notice is drawn twice.
    @MainActor
    func isInFront(_ route: Route) -> Bool {
        let isUnderSheet = route.isFolderManagerPresented || route.isTrashPresented

        return switch self {
        case .sheet: true
        case .shell: !isUnderSheet && route.path.isEmpty
        case .page(let id): !isUnderSheet && route.openPageId == id
        case .search(let draft): !isUnderSheet && route.path.last == .search(draft)
        }
    }
}

private struct BottomChrome<Floating: View>: ViewModifier {
    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let host: NoticeHost
    @ViewBuilder let floating: () -> Floating

    func body(content: Content) -> some View {
        content.overlay(alignment: .bottom) {
            VStack(spacing: 10) {
                if host.isInFront(route), let notice = store.notice {
                    NoticeBar(notice: notice) {
                        store.dismiss(notice, reduceMotion: reduceMotion)
                    }
                }
                floating()
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 4)
        }
        .animation(reduceMotion ? .easeInOut(duration: 0.15) : .pkQuick, value: store.notice)
    }
}

/// Applied once, at the root, so a notice is spoken once and keeps one countdown as the reader
/// moves between screens.
///
/// The countdown is the desktop's eight seconds. A notice clears itself because every action it
/// describes is reversible from elsewhere in the app, so a bar waiting to be dismissed is worse than
/// a missed undo. One with `onClose` describes no such action, and waits.
private struct NoticeLifetime: ViewModifier {
    @Environment(WorkspaceStore.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.noticeWaits) private var waits

    private struct Countdown: Equatable {
        let notice: WorkspaceStore.Notice?
        let waits: Bool
    }

    func body(content: Content) -> some View {
        content
            .task(id: Countdown(notice: store.notice, waits: waits)) {
                guard let notice = store.notice, !waits, notice.onClose == nil else { return }

                try? await Task.sleep(for: .seconds(8))
                guard !Task.isCancelled else { return }

                store.dismiss(notice, reduceMotion: reduceMotion)
            }
            // Said aloud as well as shown: VoiceOver would only find the bar by sweeping down to it,
            // and "Deleted, Undo" has to reach the person before it goes.
            .onChange(of: store.notice) { _, notice in
                guard let notice else { return }
                var spoken = notice.message
                if let action = notice.action { spoken += ". \(action.title) available." }
                AccessibilityNotification.Announcement(spoken).post()
            }
    }
}

private extension WorkspaceStore {
    /// Leaves a newer notice alone: one may have replaced this by the time its countdown or Undo ends.
    func dismiss(_ notice: Notice, reduceMotion: Bool) {
        guard self.notice == notice else { return }
        withAnimation(reduceMotion ? nil : .pkQuick) { self.notice = nil }
    }
}
