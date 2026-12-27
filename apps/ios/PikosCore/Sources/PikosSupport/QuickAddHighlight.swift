import Foundation

/// Which words of a quick-add line the parser took, so the field can colour them where they were
/// typed.
///
/// The parser reports what it understood, not where. What it leaves behind is the title, so the
/// words of the line that are not in the title, in order, are the ones it read. A word-level
/// longest common subsequence finds them without a second grammar on this side.
public enum QuickAddHighlight {
    public enum Kind: Equatable, Sendable {
        /// A date, a time, a repeat or a reminder: everything the parser reads that has no sigil.
        case when
        case priority
        case tag
        case folder
        /// Everything after `//`.
        case note
    }

    public struct Token: Equatable, Sendable {
        public let range: Range<String.Index>
        public let kind: Kind
    }

    /// Set apart by whitespace, as the parser reads it, so a web address isn't a note.
    private static let noteMarker = #"(?<!\S)//(?!\S)"#

    public static func tokens(in line: String, title: String) -> [Token] {
        let words = split(line)
        guard !words.isEmpty else { return [] }

        var tokens: [Token] = []
        var considered = words
        if let marker = line.range(of: noteMarker, options: .regularExpression) {
            tokens.append(Token(range: marker.lowerBound..<line.endIndex, kind: .note))
            considered = words.filter { $0.range.upperBound <= marker.lowerBound }
        }

        let titleWords = split(title).map { normalised(String(title[$0.range])) }
        let lineWords = considered.map { normalised(String(line[$0.range])) }
        let kept = commonSubsequence(lineWords, titleWords)

        for (index, word) in considered.enumerated() where !kept.contains(index) {
            if let previous = tokens.last, previous.range.upperBound == word.range.lowerBound {
                tokens[tokens.count - 1] = Token(
                    range: previous.range.lowerBound..<word.range.upperBound, kind: previous.kind)
                continue
            }

            tokens.append(Token(range: word.range, kind: kind(of: line[word.range])))
        }
        return tokens.sorted { $0.range.lowerBound < $1.range.lowerBound }
    }

    /// The line without the words read as a date or a time, for a date the controls hold instead.
    /// A repeat's or a reminder's words are `when` too, so a caller with either keeps the line.
    public static func removingWhen(from line: String, title: String) -> String {
        var kept = ""
        var from = line.startIndex
        for token in tokens(in: line, title: title) where token.kind == .when {
            kept += line[from..<token.range.lowerBound]
            from = line[token.range.upperBound...].firstIndex { !$0.isWhitespace } ?? line.endIndex
        }

        return kept + line[from...]
    }

    private struct Word {
        let range: Range<String.Index>
    }

    /// Each end mark is a word of its own, because the parser moves one left behind by a token onto
    /// the word before it: "dentist thursday !" is titled "dentist!".
    private static func split(_ text: String) -> [Word] {
        var words: [Word] = []
        var start: String.Index?
        for index in text.indices {
            if text[index].isWhitespace {
                if let begun = start { words += splitEndMarks(text, begun..<index) }
                start = nil
            } else if start == nil {
                start = index
            }
        }
        if let begun = start { words += splitEndMarks(text, begun..<text.endIndex) }
        return words
    }

    private static func splitEndMarks(_ text: String, _ range: Range<String.Index>) -> [Word] {
        let marks = text[range].reversed().prefix { ".!?".contains($0) }.count
        let bodyEnd = text.index(range.upperBound, offsetBy: -marks)
        let body = bodyEnd > range.lowerBound ? [Word(range: range.lowerBound..<bodyEnd)] : []

        return body + text[bodyEnd..<range.upperBound].indices.map { Word(range: $0..<text.index(after: $0)) }
    }

    private static func normalised(_ word: String) -> String {
        word.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
    }

    private static func kind(of word: Substring) -> Kind {
        switch word.first {
        case "#": return .tag
        case "~": return .folder
        case "!": return .priority
        default: return .when
        }
    }

    /// Indices into `a` of one longest subsequence shared with `b`.
    private static func commonSubsequence(_ a: [String], _ b: [String]) -> Set<Int> {
        guard !a.isEmpty, !b.isEmpty else { return [] }
        var lengths = Array(repeating: Array(repeating: 0, count: b.count + 1), count: a.count + 1)
        for i in stride(from: a.count - 1, through: 0, by: -1) {
            for j in stride(from: b.count - 1, through: 0, by: -1) {
                lengths[i][j] = a[i] == b[j] ? lengths[i + 1][j + 1] + 1 : max(lengths[i + 1][j], lengths[i][j + 1])
            }
        }
        var kept: Set<Int> = []
        var i = 0
        var j = 0
        while i < a.count && j < b.count {
            if a[i] == b[j] {
                kept.insert(i)
                i += 1
                j += 1
            } else if lengths[i + 1][j] >= lengths[i][j + 1] {
                i += 1
            } else {
                j += 1
            }
        }
        return kept
    }
}
