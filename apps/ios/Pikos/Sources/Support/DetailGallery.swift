#if DEBUG
    import PikosCore
    import PikosSupport
    import SwiftUI

    /// Every detail's chip, set, unset and on a page a calendar owns, for the screen tour. Launched with
    /// `-PikosDetailGallery YES`.
    struct DetailGallery: View {
        static var isRequested: Bool { UserDefaults.standard.bool(forKey: "PikosDetailGallery") }

        private static let green = Color(hex: "#57A872")
        private static let weekdays = RepeatLabel(short: "Weekdays", full: "Every weekday")

        var body: some View {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    board("Set") {
                        chip(.status(.open))
                        chip(.folder(name: "Health", color: Self.green))
                        when("Tomorrow", "3:00pm")
                        chip(.reminder(.own, spoken: "10 min"))
                        chip(.repeats(Self.weekdays))
                        chip(.priority(.high))
                        chip(.tags(["health", "family"]))
                    }
                    board("Not set") {
                        chip(.status(.open))
                        chip(.inbox)
                        chip(.date(nil))
                        chip(.reminder(.none, spoken: "Remind"))
                        chip(.repeats(nil))
                        chip(.priority(nil))
                        chip(.tags([]))
                    }
                    board("A calendar’s page") {
                        chip(.status(.open))
                        chip(.calendar(name: "Work"))
                        chip(.date("Tomorrow, 3–4pm"))
                        chip(.reminder(.byDefault, spoken: "10 min"))
                        chip(.repeats(RepeatLabel(short: "Every weekday", full: "Every weekday")))
                    }
                    board("Other values") {
                        chip(.status(.done))
                        chip(.status(.skipped))
                        when("Tomorrow", nil)
                        when("Fri, Dec 26", "3:00pm", tone: .overdue)
                        when("Now, until 3:00pm", "2–3pm", tone: .now)
                        chip(.reminder(.never, spoken: "No reminder"))
                        chip(.reminder(.silenced("Reminders off"), spoken: "10 min, reminders off"))
                        chip(.priority(.urgent))
                        chip(.priority(.medium))
                        chip(.priority(.low))
                    }
                    board("Read back in Quick Add") {
                        chip(.readBack(.unmatchedFolder("Garden")))
                        chip(.readBack(.reminder("Remind 10 min before")))
                        chip(.readBack(.note))
                    }
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(.surfacePrimary)
        }

        private func board(_ title: String, @ViewBuilder chips: () -> some View) -> some View {
            VStack(alignment: .leading, spacing: 8) {
                Text(title).sectionLabelStyle()
                FlowLayout(spacing: DetailChip.gap, lineSpacing: DetailChip.gap) { chips() }
            }
        }

        private func chip(_ detail: PageDetail) -> some View {
            DetailChip(detail)
        }

        private func when(_ day: String, _ time: String?, tone: RowDateTone = .quiet) -> some View {
            DateAndTimeChip(isSet: true) {
                DetailChip(.date(day, tone: tone))
            } time: {
                DetailChip(.time(time, tone: tone))
            }
        }
    }
#endif
