import XCTest

/// One issue the system's accessibility audit raised on a surface of the tour.
@MainActor
struct AuditFinding {
    let surface: String
    let type: XCUIAccessibilityAuditType
    let issue: String
    /// The audit names no element for some issues, and one can go between being found and being read.
    let element: XCUIElementSnapshot?

    var name: String {
        guard let element else { return "" }
        return element.label.isEmpty ? element.identifier : element.label
    }

    var description: String {
        "\(surface): \(issue) [\(elementDescription)]"
    }

    private var elementDescription: String {
        guard let element else { return "no element" }
        let frame = element.frame
        let place = "\(Int(frame.minX)),\(Int(frame.minY)) \(Int(frame.width))×\(Int(frame.height))"

        return "\(name.isEmpty ? "unnamed" : name), type \(element.elementType.rawValue) at \(place)"
    }
}

/// An issue the tour reports without failing on it.
@MainActor
struct KnownAuditIssue {
    let why: String
    let covers: @MainActor (AuditFinding) -> Bool

    static func covering(_ finding: AuditFinding) -> KnownAuditIssue? {
        all.first { $0.covers(finding) }
    }

    private static let controls: Set<XCUIElement.ElementType> = [
        .button, .link, .switch, .slider, .stepper, .segmentedControl, .textField, .secureTextField,
        .searchField, .textView, .menuItem,
    ]

    /// Surfaces where the audit reads text in the picture that no element carries.
    private static let surfacesWithUnspokenText: Set<String> = [
        "Day", "Three days", "Month", "An empty month", "Three empty days", "A packed day",
        "A packed day, every all-day page shown", "Three packed days", "A month with a packed day",
        "Up next on a packed day",
        "Delete a repeating page, asked which dates",
        "Quick add", "Quick add opened from Today", "Quick add opened from a folder", "Quick add, a sentence read",
        "Folder, from a swipe", "Repeat", "Tags", "When sheet",
        "Time, on one date of a series", "Time, on the page's day",
        "Time, an all-day page", "Time, a timed page",
        "Time, after its day couldn't be read",
        "When, an all-day page", "When, a timed page", "When, words that aren't a date",
        "Repeat, on a page with no date", "Repeat, a weekday repeat",
        "Repeat, after it couldn't be read",
        "Tags, with none anywhere", "Tags, on a page with many", "Tags, with many to choose from",
    ]

    private static func isSmallControl(_ finding: AuditFinding) -> Bool {
        guard finding.type == .hitRegion, let element = finding.element else { return false }
        return controls.contains(element.elementType)
    }

    private static func isUnnamed(_ finding: AuditFinding) -> Bool {
        finding.type == .sufficientElementDescription && finding.name.isEmpty
    }

    static let all: [KnownAuditIssue] = [
        KnownAuditIssue(why: "Read off the picture, so text under a scrim, glass or a fade fails; the tokens' own tests hold contrast") {
            $0.type == .contrast
        },
        KnownAuditIssue(why: "Text, a folder's dot or a repeat mark is part of its row, not a target of its own") {
            guard $0.type == .hitRegion, let element = $0.element else { return false }
            return !controls.contains(element.elementType)
        },
        KnownAuditIssue(why: "Gone before it could be read, like a notice that timed out") {
            $0.type == .hitRegion && $0.element == nil
        },
        KnownAuditIssue(why: "A formatting button is 44 points square, and the audit measures its icon") {
            let names = [
                "Bold", "Italic", "Bullet list", "Task list", "Link", "Insert photo", "More formatting", "Hide keyboard",
            ]
            return isSmallControl($0) && names.contains($0.name)
        },
        KnownAuditIssue(why: "The system's own bar and search field give these their target") {
            isSmallControl($0) && ["Select", "Select all", "Deselect all", "Done", "Clear text"].contains($0.name)
        },
        KnownAuditIssue(why: "Quick Add's line is one line tall until it wraps, and the keyboard is already in it") {
            isSmallControl($0) && $0.name == "What needs doing?"
        },
        KnownAuditIssue(why: "A widget's rows are as tall as its size leaves room for") {
            isSmallControl($0) && $0.surface.hasPrefix("Gallery: ")
        },
        KnownAuditIssue(why: "The day's now line, which VoiceOver skips") {
            isUnnamed($0) && $0.element?.elementType == .other && ($0.element?.frame.height ?? .infinity) < 10
        },
        KnownAuditIssue(why: "The room kept clear under the bottom bar, or the hours' fade there, which hold nothing to describe") {
            guard isUnnamed($0), let element = $0.element, element.elementType == .other else { return false }
            let isUnderTheBar = element.frame.minY > 700 && element.frame.height >= 76
            return isUnderTheBar
        },
        KnownAuditIssue(why: "Six pages at one time share a day a third of the phone wide; One day has them wider") {
            isSmallControl($0) && $0.surface == "Three packed days" && $0.name.contains(" calls, ")
        },
        KnownAuditIssue(why: "A calendar's block or month cell is read as one element, and a sheet hides the page behind it") {
            // On an iPad the calendar is beside or behind every surface.
            let showsUnspokenText = surfacesWithUnspokenText.contains($0.surface) || $0.surface.hasPrefix("iPad ")
            return $0.type == .elementDetection && $0.element == nil && showsUnspokenText
        },
        KnownAuditIssue(why: "The keyboard's three suggestions while it has none") {
            let isSearching =
                $0.surface.hasPrefix("iPad ") && $0.surface.hasSuffix(": search")
                || $0.surface == "When, words that aren't a date"
            return isUnnamed($0) && isSearching && $0.element?.elementType == .other
        },
        KnownAuditIssue(why: "The system's share sheet") {
            $0.surface == "Export share sheet"
        },
        KnownAuditIssue(why: "About shows the workspace file's own name") {
            $0.surface == "About" && $0.name == "pikos.sqlite"
        },
    ]
}
