import SwiftUI

/// What Today shows on a first launch, until the first page is added: the desktop's invitation, in
/// its words, with the calendar offered quietly at the foot.
struct FirstPageInvitation: View {
    let offersCalendar: Bool

    @Environment(WorkspaceStore.self) private var store
    @Environment(Route.self) private var route
    @Environment(\.shellLayout) private var layout

    var body: some View {
        VStack(spacing: 0) {
            Spacer(minLength: 24)
            VStack(spacing: 16) {
                EmptyState(String(localized: "What’s coming up this week?")) {
                    Text("Try “Call the dentist today 3pm”")
                }
                addButton
            }
            Spacer(minLength: 24)
            if offersCalendar {
                connectButton
            }
        }
    }

    private var addButton: some View {
        Button {
            route.presentQuickAdd(from: store, in: layout)
        } label: {
            Text("Add a page")
                .font(.pkUI)
                .foregroundStyle(.textInverse)
                .padding(.horizontal, 20)
                .padding(.vertical, 10)
                .frame(minHeight: 44)
                .background(.textAction, in: Capsule())
                .contentShape(Capsule())
                .pointerHighlight(in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private var connectButton: some View {
        Button {
            route.openCalendarAccountSettings()
        } label: {
            Text("Connect a calendar")
                .font(.pkBodySm)
                .multilineTextAlignment(.center)
                .foregroundStyle(.textTertiary)
                .padding(.horizontal, 16)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlight(in: Capsule())
        }
        .buttonStyle(.plain)
        .padding(.bottom, 8)
    }
}
