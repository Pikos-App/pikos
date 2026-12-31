import XCTest

/// The calendar: its spans, its blocks, the day it adds to and the hour it opens at.
final class CalendarTests: PikosUITestCase {
    // qa: IOS-21
    func testScrollingTheCalendarDownShrinksTheBarAndTappingBringsItBack() {
        launch(animated: true)
        app.buttons["Calendar"].firstMatch.tap()
        let grid = app.scrollViews.firstMatch
        XCTAssertTrue(grid.exists(within: Self.timeout))
        // The grid opens at the current hour, which in the evening is its end, with no room to scroll down.
        grid.swipeDown()
        grid.swipeUp()

        let show = app.buttons["Show the bar"]
        XCTAssertTrue(show.exists(within: 5), "scrolling down folds the pane switch into one button")
        let list = app.buttons["List"].firstMatch
        XCTAssertFalse(list.isHittable, "and the switch is out of the way")
        XCTAssertTrue(app.buttons["Search"].isHittable, "search stays one tap away")
        XCTAssertTrue(app.buttons["New page"].isHittable, "and so does capture")

        show.tap()
        XCTAssertTrue(list.exists(within: 5))
        XCTAssertTrue(list.isHittable, "one tap brings the bar back")
    }

    // qa: IOS-46
    /// The grid opens on the hour before now, so near either end of the day only one direction scrolls.
    func testAQuickSwipeFromEmptyGridScrollsAndDrawsNoBlock() {
        launch(animated: true)
        app.buttons["Calendar"].firstMatch.tap()
        let grid = app.scrollViews.firstMatch
        XCTAssertTrue(grid.exists(within: Self.timeout))

        grid.swipeDown(velocity: .fast)
        grid.swipeUp(velocity: .fast)

        XCTAssertTrue(app.buttons["Show the bar"].exists(within: 5), "the swipe scrolled the grid")
        XCTAssertFalse(textInput("What needs doing?").exists, "and drew no block to open quick add on")
    }

    // qa: IOS-08
    func testTheMonthViewOpensADayWhenOneIsTapped() {
        app.buttons["Calendar"].firstMatch.tap()
        let title = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        title.tap()
        app.buttons["Month"].firstMatch.tap()

        let today = app.buttons.matching(NSPredicate(format: "label CONTAINS ', today, '")).firstMatch
        XCTAssertTrue(today.exists(within: Self.timeout), "the month shows today")
        today.tap()
        XCTAssertTrue(
            app.otherElements["Week"].exists(within: Self.timeout), "and tapping it lands on the day view")
    }

    // qa: IOS-14
    /// Hold empty grid until a block appears, then draw it out: quick add opens holding the range.
    func testDraggingOutABlockOnTheCalendarOpensQuickAddWithThatRange() {
        launch(animated: true)
        app.buttons["Calendar"].firstMatch.tap()
        let grid = app.scrollViews.firstMatch
        XCTAssertTrue(grid.exists(within: Self.timeout))
        // Yesterday is always empty: the welcome page's block sits two hours from now, where the press can land on it.
        app.buttons["Previous"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Today"].firstMatch.isEnabled, "moved off today")

        let press = grid.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.25))
        press.press(
            forDuration: 1.0, thenDragTo: press.withOffset(CGVector(dx: 0, dy: grid.frame.height * 0.3)),
            withVelocity: .slow, thenHoldForDuration: 0.3)

        let time = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Time:' AND label CONTAINS '–'")).firstMatch
        XCTAssertTrue(time.exists(within: 5), "quick add opens on the drawn start and end")
    }

    // qa: IOS-55
    func testOnlyACalendarOfSeveralDaysHeadsItsColumns() {
        let calendar = app.buttons["Calendar"].firstMatch
        XCTAssertTrue(calendar.exists(within: Self.timeout))
        calendar.tap()
        let todayHeader = Date().formatted(.dateTime.weekday(.wide).month(.wide).day())
        let header = app.descendants(matching: .any).matching(
            NSPredicate(format: "label == %@", todayHeader)
        ).firstMatch
        XCTAssertTrue(app.otherElements["Week"].exists(within: Self.timeout))
        XCTAssertFalse(header.exists, "one day needs no column header; the week strip names it")

        let title = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch
        title.tap()
        app.buttons["Three days"].firstMatch.tap()

        XCTAssertTrue(header.exists(within: Self.timeout), "three days head each column with its day")
    }

    // qa: IOS-101
    func testADayTappedInMonthHasOneTapBackToMonth() {
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].exists(within: Self.timeout))
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch.tap()
        app.buttons["Month"].firstMatch.tap()

        let todayLabel = Date().formatted(.dateTime.weekday(.wide).month(.wide).day()) + ", today"
        let todayCell = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", todayLabel)).firstMatch
        XCTAssertTrue(todayCell.exists(within: Self.timeout))
        let back = app.buttons["Back to Month"].firstMatch
        XCTAssertFalse(back.exists, "Month itself has nowhere to go back to")
        todayCell.tap()

        let monthTitle = app.buttons["Visible days, " + Date().formatted(.dateTime.month(.wide))].firstMatch
        XCTAssertTrue(back.exists(within: Self.timeout), "the day opened from Month offers the way back")
        XCTAssertFalse(monthTitle.exists)
        back.tap()

        XCTAssertTrue(monthTitle.exists(within: Self.timeout), "one tap returns to the month")
        XCTAssertFalse(back.exists)
    }

    func testAPhoneOnTheHebrewCalendarNamesMonthAndItsDaysAsTheyAreNumbered() {
        launch(arguments: ["-AppleLocale", "en_US@calendar=hebrew"])
        app.buttons["Calendar"].firstMatch.tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch.tap()
        app.buttons["Month"].firstMatch.tap()

        let month = Date().formatted(.dateTime.month(.wide))
        let monthTitle = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Visible days, \(month)"))
        XCTAssertTrue(monthTitle.firstMatch.exists(within: Self.timeout))
        let today = Date().formatted(.dateTime.weekday(.wide).month(.wide).day()) + ", today"
        let todayCell = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", today)).firstMatch
        XCTAssertTrue(todayCell.exists(within: Self.timeout))
    }

    // qa: IOS-102
    func testMonthMarksTheDayTheBarsAddLandsOn() {
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.otherElements["Week"].exists(within: Self.timeout))
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch.tap()
        app.buttons["Month"].firstMatch.tap()
        app.buttons["Next"].firstMatch.tap()

        let target = Calendar.current.date(byAdding: .month, value: 1, to: Date())!
        let targetLabel = target.formatted(.dateTime.weekday(.wide).month(.wide).day())
        let targetCell = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", targetLabel)).firstMatch
        XCTAssertTrue(targetCell.exists(within: Self.timeout))
        XCTAssertTrue(targetCell.isSelected, "the day the arrow moved to is the one marked")

        quickAdd("Book the dentist")

        let parts = Calendar.current.dateComponents([.year, .month, .day], from: target)
        let expected = String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
        let isScheduled = NSPredicate { _, _ in self.scheduledStart(titled: "Book the dentist") != nil }
        expectation(for: isScheduled, evaluatedWith: nil)
        waitForExpectations(timeout: Self.timeout)
        XCTAssertEqual(scheduledStart(titled: "Book the dentist"), expected, "the + adds on the marked day")
    }

    // qa: IOS-27
    func testTheWeekStripMarksTheDayItMovedTo() {
        app.buttons["Calendar"].firstMatch.tap()
        let week = app.otherElements["Week"]
        XCTAssertTrue(week.exists(within: Self.timeout))
        let today = week.buttons.matching(NSPredicate(format: "label CONTAINS ', today'")).firstMatch
        XCTAssertTrue(today.isSelected, "the day view opens on today")

        let other = week.buttons.matching(NSPredicate(format: "NOT (label CONTAINS ', today')")).firstMatch
        other.tap()
        XCTAssertTrue(other.isSelected, "the tapped day is the one marked")
        XCTAssertFalse(today.isSelected, "and today no longer is")
    }

    // qa: IOS-66
    func testTappingCalendarAgainGoesBackToToday() {
        let calendar = app.buttons["Calendar"].firstMatch
        calendar.tap()
        let week = app.otherElements["Week"]
        XCTAssertTrue(week.exists(within: Self.timeout))
        let today = week.buttons.matching(NSPredicate(format: "label CONTAINS ', today'")).firstMatch
        let other = week.buttons.matching(NSPredicate(format: "NOT (label CONTAINS ', today')")).firstMatch
        other.tap()
        XCTAssertTrue(other.isSelected)

        calendar.tap()

        let isBackOnToday = NSPredicate(format: "isSelected == true")
        expectation(for: isBackOnToday, evaluatedWith: today)
        waitForExpectations(timeout: Self.timeout)
        XCTAssertFalse(other.isSelected, "the day it was on no longer is")
    }

    // qa: IOS-250
    func testAShortPageAndTheOneRightAfterItAreEachFullWidthAndATapJustAboveTheShortOneOpensIt() {
        // Inside the hours the grid draws, as below.
        let hour = min(max(Calendar.current.component(.hour, from: Date()) + 1, 7), 20)
        let clock = "\(hour % 12 == 0 ? 12 : hour % 12)"
        let half = hour < 12 ? "am" : "pm"
        launch(with: ["Skincare today at \(clock)\(half) for 15m", "Reading today at \(clock):15\(half) for 45m"])
        assertRowExists("Skincare")
        app.buttons["Calendar"].firstMatch.tap()

        let block = { (title: String) in
            self.app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", title)).firstMatch
        }
        XCTAssertTrue(block("Skincare").exists(within: Self.timeout))
        let short = block("Skincare").frame
        let next = block("Reading").frame
        XCTAssertEqual(short.width, next.width, accuracy: 1)
        XCTAssertEqual(short.minX, next.minX, accuracy: 1, "neither sits beside the other")
        XCTAssertLessThanOrEqual(short.maxY, next.minY + 0.5, "nor covers it")

        block("Skincare").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0))
            .withOffset(CGVector(dx: 0, dy: -3)).tap()
        XCTAssertTrue(app.webViews.firstMatch.exists(within: Self.timeout), "the short page opens")
    }

    // qa: IOS-24
    func testTappingABlockOpensItsPage() throws {
        // An hour from now, kept inside the hours the grid draws: a block wholly in the folded early
        // or late hours is counted by its band rather than drawn, as on the Mac.
        let hour = min(max(Calendar.current.component(.hour, from: Date()) + 1, 7), 21)
        let clock = "\(hour % 12 == 0 ? 12 : hour % 12)\(hour < 12 ? "am" : "pm")"
        launch(with: ["Dentist today at \(clock) for 30m"])
        assertRowExists("Dentist")
        app.buttons["Calendar"].firstMatch.tap()

        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Dentist'")).firstMatch
        XCTAssertTrue(block.exists(within: Self.timeout), "the page is on the calendar")
        block.tap()
        XCTAssertTrue(app.webViews.firstMatch.exists(within: Self.timeout), "one tap opens the page")
    }

    // qa: IOS-166, IOS-184
    func testARepeatingBlocksCheckboxFinishesThatDateAndTheBlockSaysSo() {
        let hour = min(max(Calendar.current.component(.hour, from: Date()) + 1, 7), 21)
        let clock = "\(hour % 12 == 0 ? 12 : hour % 12)\(hour < 12 ? "am" : "pm")"
        launch(with: ["Standup \(storedDay(0)) every day at \(clock) for 1h"])
        assertRowExists("Standup")
        let firstDay = scheduledStart(titled: "Standup")
        app.buttons["Calendar"].firstMatch.tap()
        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Standup'")).firstMatch
        XCTAssertTrue(block.waitForHittable())

        block.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 14, dy: 12)).tap()

        wait(until: { self.scheduledStart(titled: "Standup") != firstDay })
        let done = app.scrollViews.buttons.matching(
            NSPredicate(format: "label BEGINSWITH 'Standup, ' AND label ENDSWITH ', done'"))
        XCTAssertTrue(done.firstMatch.exists(within: Self.timeout))
        XCTAssertFalse(app.webViews.firstMatch.exists, "the box ticks and doesn't open the page")
    }

    // qa: IOS-143
    func testAListRowAndACalendarBlockFollowA24HourClock() {
        app.terminate()
        app.launchArguments += ["-AppleICUForce24HourTime", "<true/>"]
        app.launch()
        quickAdd("Late swim today at 9pm")

        let time = NSPredicate(format: "label CONTAINS '21:00'")
        XCTAssertTrue(
            app.collectionViews.descendants(matching: .any).matching(time).firstMatch.exists(within: Self.timeout),
            "the row says 21:00")

        app.buttons["Calendar"].firstMatch.tap()
        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Late swim'")).firstMatch
        XCTAssertTrue(block.exists(within: Self.timeout))
        XCTAssertTrue(time.evaluate(with: block), "and so does its block: \(block.label)")
        XCTAssertEqual(
            app.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES '.*[0-9] ?([ap]m|[AP]M).*'")).count, 0,
            "with no 12-hour time left on the screen")
    }

    // qa: IOS-28
    func testTheCalendarButtonOpensOnTodayAtTheHourBeforeNow() {
        let far = FarHour()
        launch(with: ["Swim today at \(far.clock)"])
        assertRowExists("Swim")
        app.buttons["Calendar"].firstMatch.tap()

        let grid = app.scrollViews.firstMatch
        XCTAssertTrue(grid.exists(within: Self.timeout))
        let block = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Swim'")).firstMatch
        for _ in 0..<6 where !block.isHittable { far.scroll(grid) }
        XCTAssertTrue(block.isHittable, "scrolled to the far hour")
        app.buttons["Next"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Today"].firstMatch.isEnabled, "and moved off today")

        // Only scrolling down folds the bar.
        let show = app.buttons["Show the bar"].firstMatch
        if show.exists { show.tap() }
        app.buttons["List"].firstMatch.tap()
        assertRowExists("Swim")
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(block.exists(within: Self.timeout), "back on today")
        XCTAssertFalse(app.buttons["Today"].firstMatch.isEnabled, "with today on screen")
        XCTAssertFalse(block.isHittable, "at the hour before now rather than the far hour")
    }

    // qa: IOS-76
    func testTheArrowsAndASwipeMoveAWeekAndKeepTheHoursOnScreen() {
        let far = FarHour()
        launch(with: ["Swim today at \(far.clock)", "Run in 7 days at \(far.clock)"], animated: true)
        app.buttons["Calendar"].firstMatch.tap()

        let grid = app.scrollViews.firstMatch
        XCTAssertTrue(grid.exists(within: Self.timeout))
        let swim = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Swim'")).firstMatch
        XCTAssertTrue(swim.exists(within: Self.timeout))
        XCTAssertFalse(swim.isHittable, "the grid opens away from the far hour")
        for _ in 0..<6 where !swim.isHittable { far.scroll(grid) }
        XCTAssertTrue(swim.isHittable, "scrolled to the far hour")

        app.buttons["Next"].firstMatch.tap()
        let run = app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Run'")).firstMatch
        XCTAssertTrue(run.exists(within: Self.timeout), "the same weekday a week on")
        XCTAssertTrue(run.isHittable, "still at the far hour")

        grid.swipeRight()
        XCTAssertTrue(swim.exists(within: Self.timeout), "a swipe goes back the week")
        XCTAssertTrue(swim.isHittable, "still at the far hour after a swipe")

        let strip = app.otherElements["Week"].buttons
        let isToday = NSPredicate(format: "label CONTAINS ', today'")
        strip.matching(NSCompoundPredicate(notPredicateWithSubpredicate: isToday)).firstMatch.tap()
        XCTAssertTrue(swim.isGone(within: Self.timeout), "the week strip goes to another day")
        strip.matching(isToday).firstMatch.tap()
        XCTAssertTrue(swim.exists(within: Self.timeout), "and back to today")
        XCTAssertTrue(swim.isHittable, "still at the far hour after picking a day")
    }

    // qa: IOS-266
    func testABlockHeldLongEnoughForItsMenuIsCarriedUpAndDown() {
        openTomorrow(with: "Dentist tomorrow at 1pm for 1h")
        let block = calendarBlock("Dentist")

        carry(block, by: CGVector(dx: 0, dy: -hourHeight(of: block) * 2))
        wait { self.scheduledStart(titled: "Dentist") == "\(self.storedDay(1))T11:00:00" }
        XCTAssertTrue(app.buttons["Undo"].firstMatch.exists(within: 5))

        carry(block, by: CGVector(dx: 0, dy: hourHeight(of: block) * 3))
        wait { self.scheduledStart(titled: "Dentist") == "\(self.storedDay(1))T14:00:00" }
    }

    // qa: IOS-267
    func testABlockHeldAndLetGoOpensItsMenuEachTimeAndNotItsPage() {
        openTomorrow(with: "Dentist tomorrow at 1pm for 1h")

        for _ in 0..<2 {
            holdForMenu(calendarBlock("Dentist"))
            XCTAssertTrue(app.buttons["Tags…"].firstMatch.exists(within: 5), "the menu opens")
            XCTAssertFalse(app.webViews.firstMatch.exists, "and the page doesn't")
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.75)).tap()
            XCTAssertTrue(app.buttons["Tags…"].firstMatch.isGone(within: 5), "a tap beside it closes it")
        }

        holdForMenu(calendarBlock("Dentist"))
        XCTAssertTrue(app.buttons["Tags…"].firstMatch.exists(within: 5))
        XCTAssertFalse(app.buttons["Open"].firstMatch.exists, "a tap on the block is what opens it")
        tapInMenu(app.buttons["Tags…"].firstMatch)
        let done = app.buttons["Done"].firstMatch
        XCTAssertTrue(done.exists(within: Self.timeout), "an item in it works")
        done.tap()
        XCTAssertTrue(calendarBlock("Dentist").waitForHittable())
        XCTAssertFalse(app.buttons["Tags…"].firstMatch.exists(within: 2), "coming back doesn't open it again")

        // XCTest's own point for the block can be its checkbox.
        calendarBlock("Dentist").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.webViews.firstMatch.exists(within: Self.timeout), "and a tap still opens the page")
    }

    // qa: IOS-270
    func testASwipeThatStartsOnABlockScrollsTheHoursAndTurnsThePage() {
        openTomorrow(with: "Dentist tomorrow at 1pm for 1h")
        let block = calendarBlock("Dentist")
        let before = block.settledFrame()

        block.swipeUp(velocity: .slow)
        XCTAssertLessThan(block.settledFrame().minY, before.minY - 20, "the hours scrolled")

        bringIntoView(block)
        block.swipeLeft()
        XCTAssertTrue(block.isGone(within: 5), "another week")
        XCTAssertEqual(scheduledStart(titled: "Dentist"), "\(storedDay(1))T13:00:00", "and the page stayed put")
    }

    // qa: IOS-82
    func testABlockIsCarriedToTheAllDayStripAndBackOntoAnHour() {
        openTomorrow(with: "Dentist tomorrow at 1pm for 1h")
        let block = calendarBlock("Dentist")
        let strip = app.otherElements["Week"].frame.maxY + 16

        carry(block, by: CGVector(dx: 0, dy: strip - block.settledFrame().midY))
        wait { self.scheduledStart(titled: "Dentist") == self.storedDay(1) }

        let bar = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Dentist, all day'")).firstMatch
        XCTAssertTrue(bar.exists(within: 5))
        carry(bar, by: CGVector(dx: 0, dy: 250))
        wait { self.scheduledStart(titled: "Dentist")?.hasPrefix("\(self.storedDay(1))T") == true }
    }

    // qa: IOS-268
    func testABlockHeldAtTheFootOfTheHoursScrollsThemOn() {
        openTomorrow(with: "Dentist tomorrow at 1pm for 1h")
        let block = calendarBlock("Dentist")
        let from = block.settledFrame()
        let foot = app.frame.maxY - 120

        TouchPath(stops: [
            .init(point: CGPoint(x: from.midX, y: from.midY), hold: 0.8),
            .init(point: CGPoint(x: from.midX, y: foot), hold: 4),
        ]).perform()

        wait { (self.scheduledStart(titled: "Dentist") ?? "") >= "\(self.storedDay(1))T21:00:00" }
    }

    // qa: IOS-269
    func testABlockCarriedSidewaysChangesDayWithoutTurningThePage() {
        launch(with: ["Dentist today at 1pm for 1h"], animated: true)
        app.buttons["Calendar"].firstMatch.tap()
        let title = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch
        XCTAssertTrue(title.exists(within: Self.timeout))
        title.tap()
        app.buttons["Three days"].firstMatch.tap()
        bringIntoView(calendarBlock("Dentist"))
        let days = title.label

        let block = calendarBlock("Dentist")
        carry(block, by: CGVector(dx: block.frame.width + 8, dy: 0))

        wait { self.scheduledStart(titled: "Dentist") == "\(self.storedDay(1))T13:00:00" }
        XCTAssertEqual(title.label, days, "the calendar stays on the days it had")
    }

    // qa: IOS-286
    func testPinchingGoesFromADayToThreeDaysToTheMonthAndBackAroundTheDayUnderTheFingers() {
        launch(with: ["Dentist today at 1pm for 1h"], animated: true)
        app.buttons["Calendar"].firstMatch.tap()
        bringIntoView(calendarBlock("Dentist"))
        let before = calendarBlock("Dentist").settledFrame()

        pinchCalendar(at: CGPoint(x: before.midX, y: before.minY - 20), closing: true)
        wait { self.calendarTitle.label == "Visible days, \(self.titled(-1, to: 1))" }
        let block = calendarBlock("Dentist").settledFrame()
        XCTAssertLessThan(block.width, before.width / 2, "one column of three")
        XCTAssertTrue((block.minX...block.maxX).contains(before.midX), "today is still under the fingers")
        XCTAssertEqual(block.minY, before.minY, accuracy: 4, "and so is the hour")

        pinchCalendar(at: CGPoint(x: block.midX, y: block.minY - 20), closing: true)
        let month = "Visible days, " + Date().formatted(.dateTime.month(.wide))
        wait { self.calendarTitle.label == month }
        let todayCell = app.buttons.matching(NSPredicate(format: "label CONTAINS ', today'")).firstMatch
        XCTAssertTrue(todayCell.isSelected, "the month opens with the pinched day marked")
        calendarTitle.tap()
        XCTAssertTrue(app.buttons["Month"].firstMatch.isSelected, "the picker shows the new span")
        calendarTitle.tap()

        let cell = todayCell.settledFrame()
        pinchCalendar(at: CGPoint(x: cell.midX, y: cell.midY), closing: false)
        XCTAssertTrue(calendarBlock("Dentist").exists(within: 5), "three days again, with today in them")
        let column = calendarBlock("Dentist").settledFrame()
        XCTAssertTrue((column.minX - 4...column.maxX + 4).contains(max(cell.midX, 60)), "under the fingers")

        pinchCalendar(at: CGPoint(x: column.midX, y: column.minY - 20), closing: false)
        let today = app.otherElements["Week"].buttons
            .matching(NSPredicate(format: "label CONTAINS ', today'")).firstMatch
        XCTAssertTrue(today.exists(within: 5), "and back to one day")
        XCTAssertTrue(today.isSelected, "which is today")
    }

    // qa: IOS-287
    func testAPinchThatTurnsBackOrHasNowhereToGoLeavesTheCalendarScrollingAndPaging() {
        launch(with: ["Dentist today at 1pm for 1h"], animated: true)
        app.buttons["Calendar"].firstMatch.tap()
        bringIntoView(calendarBlock("Dentist"))
        let day = calendarTitle.label
        let block = calendarBlock("Dentist").settledFrame()
        let beside = CGPoint(x: block.midX, y: block.minY - 20)

        TwoFingers(center: beside, apart: [260, 180, 250]).perform()
        XCTAssertEqual(calendarBlock("Dentist").settledFrame().width, block.width, accuracy: 1, "still one day")
        pinchCalendar(at: beside, closing: false)
        XCTAssertEqual(calendarBlock("Dentist").settledFrame().width, block.width, accuracy: 1, "nothing is nearer")
        XCTAssertEqual(calendarTitle.label, day, "and no finger turned the page")
        XCTAssertFalse(textInput("What needs doing?").exists, "nor drew a block")

        app.scrollViews.firstMatch.swipeUp(velocity: .slow)
        XCTAssertLessThan(calendarBlock("Dentist").settledFrame().minY, block.minY - 20, "the hours scroll")
        app.scrollViews.firstMatch.swipeLeft()
        wait { self.calendarTitle.label != day }
    }

    // qa: IOS-288
    func testABlockIsCarriedAndOpenedAfterAPinch() {
        launch(with: ["Dentist today at 1pm for 1h"], animated: true)
        app.buttons["Calendar"].firstMatch.tap()
        bringIntoView(calendarBlock("Dentist"))
        let day = calendarBlock("Dentist").settledFrame()
        pinchCalendar(at: CGPoint(x: day.midX, y: day.minY - 20), closing: true)
        wait { self.calendarBlock("Dentist").frame.width < day.width / 2 }

        let block = calendarBlock("Dentist")
        carry(block, by: CGVector(dx: block.settledFrame().width + 8, dy: 0))
        wait { self.scheduledStart(titled: "Dentist") == "\(self.storedDay(1))T13:00:00" }

        calendarBlock("Dentist").tap()
        XCTAssertTrue(app.webViews.firstMatch.exists(within: Self.timeout))
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(calendarBlock("Dentist").waitForHittable(), "and it comes back to the three days")
    }

    private var calendarTitle: XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Visible days'")).firstMatch
    }

    /// The calendar's title over several days, counted from today.
    // qa: IOS-295
    func testACalendarThatCannotBeReadSaysSoAndTriesAgain() {
        launch(with: ["Call the plumber tomorrow at 9am"])
        app.buttons["Calendar"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Next"].firstMatch.exists(within: Self.timeout))
        alterWorkspace("ALTER TABLE pages RENAME TO pages_away")

        app.buttons["Next"].firstMatch.tap()
        dismissTheFailure()

        XCTAssertTrue(app.staticTexts["Couldn’t load the calendar"].exists(within: Self.timeout))
        alterWorkspace("ALTER TABLE pages_away RENAME TO pages")
        app.buttons["Try again"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Couldn’t load the calendar"].isGone(within: Self.timeout))
    }

    // qa: IOS-298
    func testManyAllDayPagesOpenedLeaveTheHoursInReachAndScrollToTheLast() {
        let names = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
            "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"]
        launch(with: names.map { "Errand \($0) today" })
        app.buttons["Calendar"].firstMatch.tap()
        let more = app.buttons["Show 18 more all-day pages"].firstMatch
        XCTAssertTrue(more.exists(within: Self.timeout))
        XCTAssertGreaterThanOrEqual(more.frame.height, 44)

        more.tap()

        let last = calendarBlock("Errand twenty,")
        let halfway = app.windows.firstMatch.frame.midY + 80
        XCTAssertTrue(app.buttons["Show fewer all-day pages"].firstMatch.exists(within: Self.timeout))
        XCTAssertGreaterThan(last.frame.minY, halfway, "the last is past the strip's foot")
        let foot = calendarBlock("Errand ten,").coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.5))
        foot.press(forDuration: 0.05, thenDragTo: foot.withOffset(CGVector(dx: 0, dy: -260)))
        XCTAssertLessThan(last.settledFrame().maxY, halfway, "and a scroll brings it into the strip")
    }

    private func titled(_ first: Int, to last: Int) -> String {
        let day = { Calendar.current.date(byAdding: .day, value: $0, to: Date())! }
        let sameMonth = Calendar.current.isDate(day(first), equalTo: day(last), toGranularity: .month)
        let end = day(last).formatted(sameMonth ? .dateTime.day() : .dateTime.month(.abbreviated).day())
        return "\(day(first).formatted(.dateTime.month(.abbreviated).day())) – \(end)"
    }

    private func pinchCalendar(at point: CGPoint, closing: Bool) {
        TwoFingers(center: point, apart: closing ? [240, 80] : [60, 200]).perform()
    }

    private func openTomorrow(with page: String) {
        launch(with: [page], animated: true)
        app.buttons["Calendar"].firstMatch.tap()
        showCalendarDay(1)
        bringIntoView(calendarBlock("Dentist"))
    }

    private func calendarBlock(_ title: String) -> XCUIElement {
        app.scrollViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", title)).firstMatch
    }

    /// Clear of both edges, so a carry either way stays on the hours.
    private func bringIntoView(_ block: XCUIElement) {
        XCTAssertTrue(block.exists(within: Self.timeout))
        let grid = app.scrollViews.firstMatch
        for _ in 0..<4 {
            let away = block.settledFrame().midY - grid.frame.midY
            if abs(away) < 60 { return }

            let step = max(-250, min(250, -away))
            let from = grid.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.5))
            from.press(
                forDuration: 0.01, thenDragTo: from.withOffset(CGVector(dx: 0, dy: step)), withVelocity: .slow,
                thenHoldForDuration: 0.2)
        }
    }

    /// For a block an hour long.
    private func hourHeight(of block: XCUIElement) -> CGFloat { block.settledFrame().height }

    /// Held well past the point a menu used to open.
    private func carry(_ block: XCUIElement, by offset: CGVector) {
        let from = block.settledFrame()
        TouchPath(stops: [
            .init(point: CGPoint(x: from.midX, y: from.midY), hold: 1.2),
            .init(point: CGPoint(x: from.midX + offset.dx, y: from.midY + offset.dy), hold: 0.5),
        ]).perform()
    }

    /// An hour the grid doesn't show when it opens on the hour before now: the evening until noon, and
    /// the early morning after, when the evening is already on screen.
    @MainActor
    private struct FarHour {
        private let isEvening = Calendar.current.component(.hour, from: Date()) < 12

        var clock: String { isEvening ? "9pm" : "7am" }

        func scroll(_ grid: XCUIElement) {
            if isEvening { grid.swipeUp(velocity: .fast) } else { grid.swipeDown(velocity: .fast) }
        }
    }
}
