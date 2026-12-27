import PikosSupport
import SwiftUI

/// A backup in a list of ones to restore: what it is, over when it was made.
struct BackupLabel: View {
    let backup: WorkspaceFiles.Backup

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(backup.name).foregroundStyle(.textPrimary)
            Text(backup.when)
                .font(.caption)
                .foregroundStyle(.textSecondary)
        }
    }

    /// "Today at 9:41", in the wording the list uses for a schedule.
    nonisolated static func when(_ date: Date) -> String {
        let day = DayLabel.relative(DayLabel.today(now: date), today: DayLabel.today())
        return String(localized: "\(day) at \(ClockTime.string(date))")
    }
}

extension WorkspaceFiles.Backup {
    var when: String { BackupLabel.when(created) }
}
