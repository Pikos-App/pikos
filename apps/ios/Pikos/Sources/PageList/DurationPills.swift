import SwiftUI

/// The desktop's lengths. A tap sets the end that far after the start; tapping the one set
/// takes the end away. Any other length is the end time beside it.
struct DurationPills: View {
    let start: Date
    @Binding var hasEnd: Bool
    @Binding var end: Date

    private static let durations: [(label: String, minutes: Int)] = [
        ("15m", 15), ("30m", 30), ("1h", 60), ("1.5h", 90), ("2h", 120),
    ]

    var body: some View {
        let lasts = hasEnd ? Int(end.timeIntervalSince(start) / 60) : nil

        FlowLayout(spacing: 8, lineSpacing: 8) {
            ForEach(Self.durations, id: \.minutes) { duration in
                let isOn = lasts == duration.minutes
                Button {
                    hasEnd = !isOn
                    if !isOn { end = start.addingTimeInterval(TimeInterval(duration.minutes * 60)) }
                } label: {
                    Pill(title: duration.label, isOn: isOn)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Lasts \(duration.label)")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
