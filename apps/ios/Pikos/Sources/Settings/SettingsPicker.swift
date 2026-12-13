import PikosSupport
import SwiftUI

/// A setting chosen from a menu, its value under its name at accessibility sizes. The system's own
/// menu picker keeps the value to one line and cuts its middle out.
struct SettingsPicker<Value: Hashable, Choices: View>: View {
    let title: LocalizedStringKey
    @Binding var selection: Value
    let shownValue: String
    @ViewBuilder let choices: Choices

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            Menu {
                Picker(title, selection: $selection) { choices }
                    .pickerStyle(.inline)
                    .labelsHidden()
            } label: {
                HStack {
                    VStack(alignment: .leading) {
                        Text(title).foregroundStyle(.textPrimary)
                        Text(shownValue).foregroundStyle(.textSecondary)
                    }
                    .multilineTextAlignment(.leading)
                    Spacer()
                    Image(systemName: "chevron.up.chevron.down")
                        .imageScale(.small)
                        .foregroundStyle(.textSecondary)
                }
                .contentShape(Rectangle())
            }
        } else {
            Picker(title, selection: $selection) { choices }
        }
    }
}
