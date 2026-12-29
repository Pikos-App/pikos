import ActivityKit
import PikosSupport
import SwiftUI
import WidgetKit

/// A focus session, in the Dynamic Island and on the lock screen, drawn from
/// `FocusActivityAttributes`. The clock is `Text(timerInterval:)`, counted by the system from the
/// start instant, so it stays right with the app suspended. No stop button: ending a session
/// writes through the app's store, and a button here would run in this process as a second
/// writer. The tap opens the page, one tap from the stop control.
struct FocusLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FocusActivityAttributes.self) { context in
            FocusBanner(title: context.attributes.title, startedAt: context.state.startedAt)
                .widgetURL(Self.pageURL(context.attributes.pageId))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: "timer")
                        .font(.title2)
                        .foregroundStyle(Brand.accent)
                        .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(timerInterval: context.state.startedAt...Date.distantFuture, countsDown: false)
                        .font(.title2.weight(.semibold).monospacedDigit())
                        .multilineTextAlignment(.trailing)
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    Text(context.attributes.title)
                        .font(.subheadline)
                        .lineLimit(1)
                        .padding(.horizontal, 4)
                }
            } compactLeading: {
                Image(systemName: "timer")
                    .foregroundStyle(Brand.accent)
            } compactTrailing: {
                // Wide enough for "1:02:33" and no wider, so the island doesn't grow as the minutes pass.
                Text(timerInterval: context.state.startedAt...Date.distantFuture, countsDown: false)
                    .monospacedDigit()
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: 64)
            } minimal: {
                Image(systemName: "timer")
                    .foregroundStyle(Brand.accent)
            }
            .widgetURL(Self.pageURL(context.attributes.pageId))
        }
    }

    private static func pageURL(_ pageId: String) -> URL? {
        URL(string: "pikos://page/\(pageId)")
    }
}

/// A session on the lock screen, and in the banner on a phone with no Dynamic Island.
struct FocusBanner: View {
    let title: String
    let startedAt: Date

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "timer")
                .font(.title2)
                .foregroundStyle(Brand.accent)
            VStack(alignment: .leading, spacing: 2) {
                Text("Focusing")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Text(title)
                    .font(.headline)
                    .lineLimit(2)
            }
            Spacer(minLength: 0)
            clock
        }
        .padding(16)
        // The system cuts an activity off at 160 points tall, and past this size the clock leaves no title.
        .dynamicTypeSize(...WidgetText.largest)
    }

    /// A timer takes all the width it's offered, which cuts the title to a few letters, so it's drawn over the
    /// longest time it can show: the system ends an activity after eight hours.
    private var clock: some View {
        Text(verbatim: "0:00:00")
            .hidden()
            .overlay(alignment: .trailing) {
                Text(timerInterval: startedAt...Date.distantFuture, countsDown: false)
                    .multilineTextAlignment(.trailing)
            }
            .font(.title2.weight(.semibold).monospacedDigit())
            .fixedSize()
    }
}
