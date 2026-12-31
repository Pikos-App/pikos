import Foundation

/// When each part of a tick happens, counted from the tap. The Mac's are in `app.css` and `listMotion.ts`.
public enum TickMoment {
    /// The check starts once the teal has begun to fill.
    public static let checkStarts = 0.07
    /// When the finishing tap is played, as the check lands.
    public static let checkLands = 0.17
    /// How long a ticked row stays before it starts to leave.
    public static let hold = 0.36
    /// When a box that stays where it is turns from teal to grey.
    public static let settles = 0.6
}

/// Rows ticked and still on show, put back into a list read again while they are held.
public enum HeldRows {
    /// `read` with each held row of `shown` after the row it follows on screen, or first when none
    /// of the rows above it are left.
    public static func keep<Row>(
        _ held: Set<String>, shown: [Row], in read: [Row], id: (Row) -> String
    ) -> [Row] {
        var kept = read.filter { !held.contains(id($0)) }
        for (index, row) in shown.enumerated() where held.contains(id(row)) {
            let above = Set(shown[..<index].map(id))
            let place = kept.lastIndex { above.contains(id($0)) }.map { $0 + 1 } ?? 0
            kept.insert(row, at: place)
        }

        return kept
    }
}
