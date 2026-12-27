/// The page checkbox as a symbol, for menus and chips, which draw only symbols. A circled check is
/// Select mode's.
public enum TaskSymbol {
    public static let done = "checkmark.square"
    public static let open = "square"
    public static let skipped = "minus.square"

    /// The box filled in, as a widget draws it.
    public static func filled(_ status: PageStatus) -> String {
        switch status {
        case .open: return open
        case .done: return "checkmark.square.fill"
        case .skipped: return "minus.square.fill"
        }
    }
}
