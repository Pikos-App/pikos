import CoreGraphics

/// How an open page's chips are drawn so they take two rows at most.
///
/// Tags give way first: every name, then the first few and a count, then a count alone. When that isn't
/// enough a long folder name is cut, the repeat becomes its icon, the end time goes, the tags chip goes
/// and priority becomes its flag, each on top of the last. Chips too wide for two rows even then take a
/// third, given up as little as three rows ask for.
public struct ChipRows: Equatable, Sendable {
    public enum Tags: Hashable, Sendable {
        /// The first so many by name, and a count of any left.
        case named(Int)
        case counted
        case hidden
    }

    public var tags: Tags
    public var cutsFolder = false
    public var repeatIsIcon = false
    public var hidesEndTime = false
    public var priorityIsIcon = false

    /// Everything drawn whole.
    public static func whole(tagCount: Int) -> ChipRows {
        ChipRows(tags: .named(tagCount))
    }

    public static func fitting(_ chips: Widths, in width: CGFloat, gap: CGFloat) -> ChipRows {
        let steps = steps(for: chips)
        for rows in 2...3 {
            if let fit = steps.first(where: { chips.rows(drawnAs: $0, in: width, gap: gap) <= rows }) { return fit }
        }

        return steps[steps.count - 1]
    }

    /// A detail that is no narrower given way stays whole.
    private static func steps(for chips: Widths) -> [ChipRows] {
        func isNarrower(_ short: CGFloat?, than whole: CGFloat?) -> Bool {
            guard let short, let whole else { return false }
            return short < whole
        }

        let tagCount = chips.tags.count
        let named = stride(from: tagCount, to: 0, by: -1).map(Tags.named)
        var step = whole(tagCount: tagCount)
        var steps: [ChipRows] = []

        func offer(_ tags: [Tags]) {
            for choice in tags {
                step.tags = choice
                steps.append(step)
            }
        }

        offer(named + [.counted])
        step.cutsFolder = isNarrower(chips.cutFolder, than: chips.folder)
        offer(named + [.counted])
        step.repeatIsIcon = isNarrower(chips.repeatIcon, than: chips.repeats)
        offer(named + [.counted])
        step.hidesEndTime = isNarrower(chips.whenWithoutEnd, than: chips.when)
        offer(named + [.counted, .hidden])
        step.priorityIsIcon = isNarrower(chips.priorityIcon, than: chips.priority)
        offer([.hidden])

        return steps
    }

    /// Each chip's width whole and given way, nil for a chip the page doesn't show.
    public struct Widths {
        public var status: CGFloat
        public var folder: CGFloat
        public var cutFolder: CGFloat
        public var when: CGFloat?
        public var whenWithoutEnd: CGFloat?
        public var reminder: CGFloat?
        public var repeats: CGFloat?
        public var repeatIcon: CGFloat?
        public var priority: CGFloat
        public var priorityIcon: CGFloat
        public var tags: [CGFloat]
        /// The chip that counts so many tags left unnamed.
        public var moreTags: (Int) -> CGFloat
        /// The chip that counts them all, or a page without tags' icon.
        public var tagCount: CGFloat

        public init(
            status: CGFloat, folder: CGFloat, cutFolder: CGFloat, when: CGFloat?, whenWithoutEnd: CGFloat?,
            reminder: CGFloat?, repeats: CGFloat?, repeatIcon: CGFloat?, priority: CGFloat, priorityIcon: CGFloat,
            tags: [CGFloat], moreTags: @escaping (Int) -> CGFloat, tagCount: CGFloat
        ) {
            self.status = status
            self.folder = folder
            self.cutFolder = cutFolder
            self.when = when
            self.whenWithoutEnd = whenWithoutEnd
            self.reminder = reminder
            self.repeats = repeats
            self.repeatIcon = repeatIcon
            self.priority = priority
            self.priorityIcon = priorityIcon
            self.tags = tags
            self.moreTags = moreTags
            self.tagCount = tagCount
        }

        /// `.max` when one chip is wider than a row by itself.
        public func rows(drawnAs fit: ChipRows, in width: CGFloat, gap: CGFloat) -> Int {
            var rows = 1
            var x: CGFloat = 0
            for chip in drawn(as: fit) {
                if chip > width { return .max }

                let startsARow = x > 0 && x + chip > width
                if startsARow {
                    rows += 1
                    x = 0
                }
                x += chip + gap
            }

            return rows
        }

        private func drawn(as fit: ChipRows) -> [CGFloat] {
            let details = [
                status,
                fit.cutsFolder ? cutFolder : folder,
                fit.hidesEndTime ? whenWithoutEnd : when,
                reminder,
                fit.repeatIsIcon ? repeatIcon : repeats,
                fit.priorityIsIcon ? priorityIcon : priority,
            ]

            return details.compactMap { $0 } + drawnTags(fit.tags)
        }

        private func drawnTags(_ choice: Tags) -> [CGFloat] {
            switch choice {
            case .named(let shown):
                let left = tags.count - shown
                return tags.prefix(shown) + (left > 0 ? [moreTags(left)] : [])
            case .counted: return [tagCount]
            case .hidden: return []
            }
        }
    }
}
