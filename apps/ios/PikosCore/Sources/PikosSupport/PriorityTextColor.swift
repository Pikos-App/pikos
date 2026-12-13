import PikosCore

extension PikosToken {
    /// A priority's colour where it is read as words, as the desktop's `PRIORITY_COLORS` has it. The
    /// bright colours of its marks and menu dots are under 4.5:1 as text on the light grounds.
    public static func priorityText(_ priority: Priority) -> TokenColor {
        switch priority {
        case .urgent: return priorityUrgent
        case .high: return textDueSoon
        case .medium: return textSecondary
        case .low: return textTertiary
        }
    }
}
