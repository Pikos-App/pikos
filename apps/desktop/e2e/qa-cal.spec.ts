import type { Locator, Page } from "@playwright/test";
import { addDays, addMonths, format, parse } from "date-fns";

import { testNow } from "./clock";
import {
  test as appTest,
  bridgeCall,
  centreInView,
  clickBlockCheckbox,
  closeSettings,
  createFolder,
  expect,
  flushWrites,
  gutterLabel,
  hourLineY,
  lastDayOfWeek,
  mod,
  openCalendarMode,
  openEditorForPage,
  quickAdd,
  seedSynced,
  sidebarCalendarRow,
  sidebarRow,
  stamp,
} from "./fixtures";

function calendarOf(app: Page) {
  return app.getByRole("region", { name: "Week calendar" });
}

function allDayCells(app: Page) {
  return calendarOf(app).getByLabel(/^All-day events,/);
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("no box to aim at");
  return box;
}

async function centerX(locator: Locator) {
  const box = await boxOf(locator);
  return box.x + box.width / 2;
}

/** A few pixels under the line lands in the hour's first quarter at every density. */
const INTO_THE_HOUR = 6;

/** A drag's release eats any click this soon after it (see `eatNextClick`). */
const CLICK_EATEN_AFTER_RELEASE_MS = 200;

async function nameTitle(app: Page, title: string) {
  const titleInput = app.getByPlaceholder("Untitled");
  await expect(titleInput).toBeFocused();
  await titleInput.fill(title);
  await app.keyboard.press("Enter");
  await expect(titleInput).not.toBeVisible();
}

async function drag(app: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await app.mouse.move(from.x, from.y);
  await app.mouse.down();
  await app.mouse.move(from.x, from.y + 16, { steps: 4 });
  await app.mouse.move(to.x, to.y, { steps: 10 });
  await app.mouse.up();
}

async function choose(app: Page, setting: string, option: string) {
  await app.getByRole("button", { exact: true, name: "Settings" }).click();
  const settings = app.getByRole("region", { name: "Settings" });
  await settings.getByRole("button", { exact: true, name: "Calendar" }).click();
  const choice = settings
    .getByRole("group", { name: setting })
    .getByRole("button", { exact: true, name: option });
  await choice.click();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  await closeSettings(app);
}

async function pickDensity(app: Page, option: string) {
  await app.getByRole("button", { exact: true, name: "Settings" }).click();
  const settings = app.getByRole("region", { name: "Settings" });
  await settings.getByRole("button", { exact: true, name: "Calendar" }).click();
  await settings.getByRole("button", { name: /^Calendar density:/ }).click();
  await app.getByRole("button", { exact: true, name: option }).click();
  await expect(settings.getByRole("button", { name: `Calendar density: ${option}` })).toBeVisible();
  await closeSettings(app);
}

/** "All-day events, Monday October 5" → "October 5". The year isn't shown, and
 *  reading the weekday back against a guessed year would move the date. */
async function firstDay(app: Page) {
  const label = (await allDayCells(app).first().getAttribute("aria-label")) ?? "";
  return label.split(" ").slice(-2).join(" ");
}

function weekLater(day: string, weeks: number) {
  return format(addDays(parse(day, "MMMM d", testNow()), 7 * weeks), "MMMM d");
}

appTest(
  "the week view shows the all-day strip over a 24-hour grid",
  { tag: ["@CAL-01:2"] },
  async ({ app }) => {
    await openCalendarMode(app);

    await appTest.step("CAL-01 the all-day strip has a cell for each day", async () => {
      await expect(allDayCells(app)).toHaveCount(7);
    });

    await appTest.step("CAL-01 the grid under it runs all 24 hours", async () => {
      await expect(app.getByLabel("Time grid", { exact: true })).toBeVisible();
      await app.getByRole("button", { name: "Expand 12am to 6am" }).click();
      await app.getByRole("button", { name: "Expand 10pm to 12am" }).click();
      for (let hour = 1; hour < 24; hour++) await expect(gutterLabel(app, hour)).toBeAttached();
    });
  }
);

appTest(
  "dragging across empty time slots creates a page for that span",
  { tag: ["@CAL-02"] },
  async ({ app }) => {
    await openCalendarMode(app);

    await appTest.step("CAL-02 a drag from 9 to 11 AM creates a 9 to 11 page", async () => {
      // The grid opens scrolled to now, so after midday 9 AM starts above the view. Centred on
      // 10 AM, both ends of the drag are on screen.
      await centreInView(gutterLabel(app, 10));
      const x = await centerX(allDayCells(app).last());
      await drag(
        app,
        { x, y: (await hourLineY(app, 9)) + INTO_THE_HOUR },
        { x, y: (await hourLineY(app, 11)) + INTO_THE_HOUR }
      );
      await nameTitle(app, "Deep work");
      await expect(calendarOf(app).getByRole("button", { name: /^Deep work, 9–11/ })).toHaveCount(
        1
      );
    });
  }
);

appTest(
  "clicking a time slot creates a page at that time and opens its popover",
  { tag: ["@CAL-03"] },
  async ({ app }) => {
    await openCalendarMode(app);

    await appTest.step("CAL-03 a click at 2 PM opens the popover on a new page", async () => {
      await centreInView(gutterLabel(app, 14));
      await app.mouse.click(
        await centerX(allDayCells(app).last()),
        (await hourLineY(app, 14)) + INTO_THE_HOUR
      );
      await expect(app.getByPlaceholder("Untitled")).toBeFocused();
    });

    await appTest.step("CAL-03 the page is at the clicked time", async () => {
      await nameTitle(app, "Call the bank");
      await expect(
        calendarOf(app).getByRole("button", { name: /^Call the bank, 2(–|pm,)/ })
      ).toHaveCount(1);
    });
  }
);

appTest(
  "a page dragged from the list onto a time slot is scheduled there",
  { tag: ["@CAL-05:2"] },
  async ({ app }) => {
    await quickAdd(app, "Draft the brief");
    await openCalendarMode(app);
    const column = allDayCells(app).last();

    await appTest.step("CAL-05 dropping on 9 AM schedules the page at 9 AM that day", async () => {
      await centreInView(gutterLabel(app, 9));
      const item = app.locator("[data-page-list-item]").filter({ hasText: "Draft the brief" });
      const itemBox = await item.boundingBox();
      if (!itemBox) throw new Error("no list row");
      await drag(
        app,
        { x: itemBox.x + itemBox.width / 2, y: itemBox.y + itemBox.height / 2 },
        { x: await centerX(column), y: (await hourLineY(app, 9)) + INTO_THE_HOUR }
      );

      const block = calendarOf(app).getByRole("button", { name: /^Draft the brief, 9(–|am,)/ });
      await expect(block).toHaveCount(1);
      const blockX = await centerX(block);
      const columnBox = await column.boundingBox();
      if (!columnBox) throw new Error("no column");
      expect(blockX).toBeGreaterThan(columnBox.x);
      expect(blockX).toBeLessThan(columnBox.x + columnBox.width);
    });
  }
);

appTest(
  "a timed block resizes and takes an inline title edit, and both stick",
  { tag: ["@CAL-06"] },
  async ({ app, storage }) => {
    appTest.skip(
      storage !== "bridge",
      "CAL-06 reloads, and the mock keeps nothing across a reload"
    );
    await openCalendarMode(app);
    const calendar = calendarOf(app);

    // Centred on 3 PM so both hours the test uses, 2 PM and 4 PM, are on screen: scrolled only
    // until 4 PM showed, 2 PM could sit under the all-day row, where the click made nothing.
    await centreInView(gutterLabel(app, 15));
    await app.mouse.click(
      await centerX(allDayCells(app).last()),
      (await hourLineY(app, 14)) + INTO_THE_HOUR
    );
    await nameTitle(app, "Review");

    await appTest.step("CAL-06 dragging the bottom edge to 4 PM makes it run 2 to 4", async () => {
      const block = calendar.getByRole("button", { name: /^Review, 2/ });
      const box = await block.boundingBox();
      if (!box) throw new Error("no block");
      const x = box.x + box.width / 2;
      await app.mouse.move(x, box.y + box.height - 2);
      await app.mouse.down();
      await app.mouse.move(x, (await hourLineY(app, 16)) + 2, { steps: 10 });
      await app.mouse.up();
      await expect(calendar.getByRole("button", { name: /^Review, 2–4pm, / })).toHaveCount(1);
    });

    await appTest.step("CAL-06 a title edited in the block's popover renames it", async () => {
      await app.waitForTimeout(2 * CLICK_EATEN_AFTER_RELEASE_MS);
      await calendar.getByRole("button", { name: /^Review, / }).click();
      const titleInput = app.getByPlaceholder("Untitled");
      await expect(titleInput).toHaveValue("Review");
      await titleInput.fill("Design review");
      await app.keyboard.press("Enter");
      await expect(calendar.getByRole("button", { name: /^Design review, 2–4pm, / })).toHaveCount(
        1
      );
    });

    await appTest.step("CAL-06 after a relaunch both the length and the title stick", async () => {
      await flushWrites(app);
      await app.reload();
      await openCalendarMode(app);
      await expect(calendar.getByRole("button", { name: /^Design review, 2–4pm, / })).toHaveCount(
        1
      );
    });
  }
);

appTest(
  "View in calendar scrolls the page's hour into view",
  { tag: ["@CAL-07"] },
  async ({ app }) => {
    await quickAdd(app, "Budget review today 8pm");
    await openCalendarMode(app);
    const block = calendarOf(app).getByRole("button", { name: /^Budget review, 8/ });

    // A saved morning position, so a plain reveal would land away from the evening.
    await gutterLabel(app, 7).evaluate((label) => label.scrollIntoView({ block: "start" }));
    await expect(block).not.toBeInViewport();

    await appTest.step("CAL-07 View in calendar brings 8 PM into view", async () => {
      await app.getByRole("button", { name: "Show page" }).click();
      await app.locator("[data-page-list-item]").filter({ hasText: "Budget review" }).click();
      await app.getByRole("button", { name: "Show in calendar" }).click();
      await expect(calendarOf(app)).toBeVisible();
      await expect(block).toBeInViewport();
    });
  }
);

appTest(
  "month view leads chips with the title, folds the rest into +N more, and returns to the grid",
  { tag: ["@CAL-09"] },
  async ({ app }) => {
    for (const [title, time] of [
      ["Alpha sync", "9am"],
      ["Bravo sync", "10am"],
      ["Charlie sync", "11am"],
      ["Delta sync", "1pm"],
      ["Echo sync", "2pm"],
    ]) {
      await quickAdd(app, `${title} today ${time}`);
    }
    await openCalendarMode(app);
    const month = app.getByRole("region", { name: "Month calendar" });

    await appTest.step("CAL-09 m opens month view, its chips leading with the title", async () => {
      await app.keyboard.press("m");
      await expect(month).toBeVisible();
      await expect(month.getByRole("button", { name: /^Alpha sync / })).toHaveText(/^Alpha sync/);
    });

    await appTest.step("CAL-09 +N more opens the day in the time grid", async () => {
      await month.getByRole("button", { name: "+2 more" }).click();
      await expect(month).toHaveCount(0);
      await expect(calendarOf(app).getByRole("button", { name: /^Echo sync, / })).toHaveCount(1);
    });

    await appTest.step("CAL-09 a day in month view returns to the grid", async () => {
      await app.keyboard.press("m");
      await expect(month).toBeVisible();
      await month
        .getByRole("button", { name: /^Go to / })
        .first()
        .click();
      await expect(calendarOf(app)).toBeVisible();
      await expect(month).toHaveCount(0);
    });

    await appTest.step("CAL-09 month view never widens the window", async () => {
      await app.keyboard.press("m");
      await app.setViewportSize({ height: 800, width: 1000 });
      await expect(month).toBeVisible();
      await expect
        .poll(() =>
          app.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth
          )
        )
        .toBe(0);
    });
  }
);

appTest(
  "the early and late hours fold into bands that expand, move, hide events and survive reload",
  { tag: ["@CAL-11"] },
  async ({ app }) => {
    await openCalendarMode(app);
    const calendar = calendarOf(app);
    const expandTop = app.getByRole("button", { name: "Expand 12am to 6am" });
    const collapseTop = app.getByRole("button", { name: "Collapse 12am to 6am" });

    await appTest.step("CAL-11 both bands start folded at 6 AM and 10 PM", async () => {
      await expect(expandTop).toBeVisible();
      await expect(app.getByRole("button", { name: "Expand 10pm to 12am" })).toBeVisible();
    });

    await appTest.step("CAL-11 a click expands a band and its chevron folds it", async () => {
      await expandTop.click();
      await expect(collapseTop).toBeVisible();
      await collapseTop.click();
      await expect(expandTop).toBeVisible();
    });

    await appTest.step("CAL-11 an event inside a folded band shows as +N more", async () => {
      await expandTop.click();
      await app.getByLabel("Time grid", { exact: true }).evaluate((grid) => {
        grid.scrollTop = 0;
      });
      await app.mouse.click(
        await centerX(allDayCells(app).last()),
        (await hourLineY(app, 1)) + INTO_THE_HOUR
      );
      await nameTitle(app, "Early bird");
      await collapseTop.click();
      await calendar
        .getByRole("button", { name: /^\d+ more pages?: / })
        .first()
        .click();
      await expect(app.getByRole("button", { name: /^Early bird/ }).first()).toBeVisible();
      await app.keyboard.press("Escape");
    });

    let topName = "";
    let bottomName = "";

    await appTest.step("CAL-11 dragging the top boundary moves the band's hour", async () => {
      await expandTop.click();
      const handle = app.getByRole("separator", { name: "Adjust top collapse boundary" });
      await centreInView(handle);
      const box = await handle.boundingBox();
      if (!box) throw new Error("no top boundary");
      await drag(
        app,
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        { x: box.x + box.width / 2, y: box.y + 240 }
      );
      const moved = app.getByRole("button", { name: /^Collapse 12am to (?!6am)\d/ });
      await expect(moved).toBeVisible();
      topName = (await moved.getAttribute("aria-label")) ?? "";
    });

    await appTest.step("CAL-11 dragging the bottom boundary moves the band's hour", async () => {
      await app.getByRole("button", { name: "Expand 10pm to 12am" }).click();
      const handle = app.getByRole("separator", { name: "Adjust bottom collapse boundary" });
      await centreInView(handle);
      const box = await handle.boundingBox();
      if (!box) throw new Error("no bottom boundary");
      await drag(
        app,
        { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        { x: box.x + box.width / 2, y: box.y - 240 }
      );
      const moved = app.getByRole("button", { name: /^Collapse (?!10pm)\d+[ap]m to 12am$/ });
      await expect(moved).toBeVisible();
      bottomName = (await moved.getAttribute("aria-label")) ?? "";
    });

    await appTest.step("CAL-11 after a reload both bands keep their state and hour", async () => {
      await app.reload();
      await openCalendarMode(app);
      await expect(app.getByRole("button", { name: topName })).toBeVisible();
      await expect(app.getByRole("button", { name: bottomName })).toBeVisible();
    });
  }
);

appTest(
  "previous, next, arrows, Today, t and m page by week or month and jump back",
  { tag: ["@CAL-12:2"] },
  async ({ app }) => {
    await openCalendarMode(app);
    const today = await firstDay(app);
    const jumpToWeek = app.getByRole("button", { name: "Go to today" });

    await appTest.step("CAL-12 Next and Previous page one week", async () => {
      await app.getByRole("button", { exact: true, name: "Next week" }).click();
      await expect.poll(() => firstDay(app)).toBe(weekLater(today, 1));
      await app.getByRole("button", { exact: true, name: "Previous week" }).click();
      await expect.poll(() => firstDay(app)).toBe(today);
    });

    await appTest.step("CAL-12 the Right and Left arrows page one week", async () => {
      await app.keyboard.press("ArrowRight");
      await expect.poll(() => firstDay(app)).toBe(weekLater(today, 1));
      await app.keyboard.press("ArrowLeft");
      await app.keyboard.press("ArrowLeft");
      await expect.poll(() => firstDay(app)).toBe(weekLater(today, -1));
    });

    await appTest.step("CAL-12 the Today button and t return to this week", async () => {
      await expect(jumpToWeek).toBeEnabled();
      await jumpToWeek.click();
      await expect.poll(() => firstDay(app)).toBe(today);
      await expect(jumpToWeek).toBeDisabled();
      await app.keyboard.press("ArrowRight");
      await app.keyboard.press("t");
      await expect.poll(() => firstDay(app)).toBe(today);
    });

    await appTest.step("CAL-12 in month view the same controls page one month", async () => {
      await app.keyboard.press("m");
      const heading = app.getByRole("heading", { name: "Visible month" });
      const thisMonth = (await heading.textContent()) ?? "";
      const monthLater = (months: number) =>
        format(addMonths(parse(thisMonth, "MMMM yyyy", testNow()), months), "MMMM yyyy");

      await app.getByRole("button", { exact: true, name: "Next month" }).click();
      await expect(heading).toHaveText(monthLater(1));
      await app.keyboard.press("ArrowRight");
      await expect(heading).toHaveText(monthLater(2));
      await app.keyboard.press("ArrowLeft");
      await app.getByRole("button", { exact: true, name: "Previous month" }).click();
      await expect(heading).toHaveText(monthLater(0));
      await app.keyboard.press("ArrowLeft");
      await app.keyboard.press("t");
      await expect(heading).toHaveText(monthLater(0));

      await app.keyboard.press(mod("Mod+Shift+K"));
      const palette = app.getByRole("dialog", { name: "Search pages" });
      for (const label of ["Previous month", "Next month", "Switch to week view"]) {
        await expect(palette.getByRole("button", { name: new RegExp(`^${label}`) })).toBeVisible();
      }
      await app.keyboard.press("Escape");
      await expect(palette).not.toBeVisible();
    });

    await appTest.step("CAL-12 w returns to the week grid", async () => {
      await app.keyboard.press("w");
      await expect(calendarOf(app)).toBeVisible();
      await expect.poll(() => firstDay(app)).toBe(today);
    });

    await appTest.step("CAL-12 the keys leave a hidden calendar alone", async () => {
      await app.getByRole("button", { name: "Show page" }).click();
      await app.getByText("Folders", { exact: true }).click();
      await app.keyboard.press("ArrowRight");
      await app.keyboard.press("m");
      await app.getByRole("button", { name: "Show calendar" }).click();
      await expect(calendarOf(app)).toBeVisible();
      await expect.poll(() => firstDay(app)).toBe(today);
    });
  }
);

appTest(
  "an event spanning weeks continues with its title and checkbox, handles only on real edges",
  { tag: ["@CAL-13:2"] },
  async ({ app }) => {
    await openCalendarMode(app);
    const chip = calendarOf(app).getByRole("button", { name: "Conference" });
    // The edge handles are pointer-only, with nothing a role or name could expose.
    const startHandle = chip.locator('[data-resize-edge="start"]');
    const endHandle = chip.locator('[data-resize-edge="end"]');

    await allDayCells(app).last().click();
    await nameTitle(app, "Conference");
    await chip.click();
    await app.getByRole("button", { name: /^Scheduled: / }).click();
    await app.getByRole("button", { name: "Lasts 3d" }).click();
    await app.keyboard.press("Escape");
    await app.keyboard.press("Escape");

    await appTest.step(
      "CAL-13 this week's chip has no handle on the side that continues",
      async () => {
        await expect(startHandle).toHaveCount(1);
        await expect(endHandle).toHaveCount(0);
      }
    );

    await appTest.step(
      "CAL-13 next week's continuation carries the title, no handle before it",
      async () => {
        // By label: the date picker's own "Next week" preset is still on screen.
        await app.getByLabel("Next week", { exact: true }).click();
        await expect(chip).toHaveText(/Conference/);
        await expect(startHandle).toHaveCount(0);
        await expect(endHandle).toHaveCount(1);
      }
    );

    await appTest.step("CAL-13 the continuation's checkbox completes the page", async () => {
      await clickBlockCheckbox(chip, "Conference");
      await expect(
        app.locator("[data-page-list-item]").filter({ hasText: "Conference" })
      ).not.toBeVisible();
    });
  }
);

appTest(
  "Week starts on reorders the grid and the date picker",
  { tag: ["@CAL-15"] },
  async ({ app }) => {
    await quickAdd(app, "Dentist");
    const picker = app.getByRole("dialog", { name: "Schedule picker" });

    async function expectWeekStartsOn(day: "Monday" | "Sunday") {
      await openCalendarMode(app);
      await expect(allDayCells(app).first()).toHaveAttribute(
        "aria-label",
        new RegExp(`^All-day events, ${day} `)
      );

      await app.getByRole("button", { name: "Show page" }).click();
      await app.locator("[data-page-list-item]").filter({ hasText: "Dentist" }).click();
      await app.getByRole("button", { name: "Set schedule" }).click();
      await expect(picker).toBeVisible();
      const monday = await centerX(picker.getByText("Mo", { exact: true }));
      const sunday = await centerX(picker.getByText("Su", { exact: true }));
      expect(day === "Monday" ? monday < sunday : sunday < monday).toBe(true);
      await app.keyboard.press("Escape");
      await expect(picker).not.toBeVisible();
    }

    await appTest.step("CAL-15 Monday leads the grid and the picker", async () => {
      await choose(app, "Week starts on", "Monday");
      await expectWeekStartsOn("Monday");
    });

    await appTest.step("CAL-15 Sunday leads the grid and the picker", async () => {
      await choose(app, "Week starts on", "Sunday");
      await expectWeekStartsOn("Sunday");
    });
  }
);

appTest(
  "every calendar day count renders, and a narrow window or large text demotes 5, 7 and M–F",
  { tag: ["@CAL-17"] },
  async ({ app }) => {
    const cells = allDayCells(app);

    await appTest.step("CAL-17 1, 3, 5 and 7 render that many days", async () => {
      for (const count of [1, 3, 5, 7]) {
        await choose(app, "Calendar days shown", String(count));
        await openCalendarMode(app);
        await expect(cells).toHaveCount(count);
      }
    });

    await appTest.step("CAL-17 M–F renders Monday to Friday", async () => {
      await choose(app, "Calendar days shown", "M–F");
      await openCalendarMode(app);
      await expect(cells).toHaveCount(5);
      await expect(cells.first()).toHaveAttribute("aria-label", /^All-day events, Monday /);
      await expect(cells.last()).toHaveAttribute("aria-label", /^All-day events, Friday /);
    });

    await appTest.step(
      "CAL-17 a narrow window shows 3 of M–F, and widening restores it",
      async () => {
        await app.setViewportSize({ height: 720, width: 700 });
        await expect(cells).toHaveCount(3);
        await app.setViewportSize({ height: 720, width: 1280 });
        await expect(cells).toHaveCount(5);
        await expect(cells.first()).toHaveAttribute("aria-label", /^All-day events, Monday /);
      }
    );

    await appTest.step("CAL-17 a narrow window shows 3 of 5", async () => {
      await choose(app, "Calendar days shown", "5");
      await openCalendarMode(app);
      await app.setViewportSize({ height: 720, width: 700 });
      await expect(cells).toHaveCount(3);
    });

    await appTest.step(
      "CAL-17 at 200% interface text a window wide enough for 7 days shows 5",
      async () => {
        await app.setViewportSize({ height: 720, width: 1600 });
        await choose(app, "Calendar days shown", "7");
        await openCalendarMode(app);
        await expect(cells).toHaveCount(7);
        await app.evaluate(() => localStorage.setItem("pikos:interfaceTextScale", "2"));
        await app.reload();
        await openCalendarMode(app);
        await expect(cells).toHaveCount(5);
      }
    );
  }
);

appTest(
  "the calendar header leads with the month, and d, w and m pick the span",
  { tag: ["@CAL-32:2"] },
  async ({ app }) => {
    const cells = allDayCells(app);
    const now = testNow();
    const dayHeading = app.getByRole("heading", { name: "Visible day" });
    const dayTitle = (day: Date) => `${format(day, "MMMM yyyy")} ${format(day, "EEE, MMM d")}`;
    await openCalendarMode(app);

    await appTest.step("CAL-32 Week leads with the month, then the range of days", async () => {
      await expect(cells).toHaveCount(7);
      await expect(app.getByRole("heading", { name: "Visible week" })).toHaveText(
        /^[A-Z][a-z]+ \d{4} [A-Z][a-z]{2} \d+–([A-Z][a-z]{2} )?\d+$/
      );
    });

    await appTest.step("CAL-32 d shows one day, and its arrows step a day", async () => {
      await app.keyboard.press("d");
      await expect(cells).toHaveCount(1);
      await expect(dayHeading).toHaveText(dayTitle(now));
      await app.getByRole("button", { exact: true, name: "Next day" }).click();
      await expect(dayHeading).toHaveText(dayTitle(addDays(now, 1)));
      await app.getByRole("button", { name: "Go to today" }).click();
      await expect(dayHeading).toHaveText(dayTitle(now));
    });

    await appTest.step("CAL-32 m shows the month alone", async () => {
      await app.keyboard.press("m");
      await expect(app.getByRole("heading", { name: "Visible month" })).toHaveText(
        format(now, "MMMM yyyy")
      );
    });

    await appTest.step("CAL-32 w goes back to the days-shown setting", async () => {
      await app.keyboard.press("w");
      await expect(cells).toHaveCount(7);
    });
  }
);

appTest("calendar density scales the hour rows", { tag: ["@CAL-18"] }, async ({ app }) => {
  // Short enough that no density stretches its hours to fill the grid.
  await app.setViewportSize({ height: 480, width: 1280 });
  const hourPitch = async () => (await hourLineY(app, 10)) - (await hourLineY(app, 9));
  const pitches: number[] = [];

  const steps = ["Tight", "Compact", "Snug", "Normal", "Roomy", "Spacious"];
  for (const step of steps) {
    await appTest.step(`CAL-18 step ${step} sets its own hour height`, async () => {
      await pickDensity(app, step);
      await openCalendarMode(app);
      pitches.push(await hourPitch());
    });
  }

  await appTest.step("CAL-18 the rows grow with each step", () => {
    expect(new Set(pitches).size).toBe(steps.length);
    expect(pitches).toEqual([...pitches].sort((a, b) => a - b));
  });

  await appTest.step("CAL-18 the shortcuts step down and reset", async () => {
    await app.keyboard.press(mod("Mod+Alt+-"));
    await expect.poll(hourPitch).toBe(pitches[4]);
    await app.keyboard.press(mod("Mod+Alt+0"));
    await expect.poll(hourPitch).toBe(pitches[3]);
  });
});

appTest(
  "at text size 28 a narrow block's time drops to its start, whole inside the block",
  { tag: ["@CAL-25"] },
  async ({ app }) => {
    await quickAdd(app, "Planning today at 10am for 2h");
    await app.getByRole("button", { exact: true, name: "Settings" }).click();
    await app.getByRole("button", { exact: true, name: "Calendar" }).click();
    await app.getByRole("button", { name: /^Calendar text size:/ }).click();
    await app.getByRole("button", { exact: true, name: "28" }).click();
    await expect(app.getByRole("button", { name: "Calendar text size: 28" })).toBeVisible();
    await closeSettings(app);
    await openCalendarMode(app);
    await app.setViewportSize({ height: 720, width: 1000 });
    const block = calendarOf(app).getByRole("button", { name: /^Planning, 10/ });
    const time = block.getByText("10am", { exact: true });
    await centreInView(gutterLabel(app, 10));
    await expect(time).toBeVisible();

    const row = (await block.locator("[data-block-time]").boundingBox())!;
    const start = (await time.boundingBox())!;
    const range = (await block.getByText(/^10.*–/).boundingBox())!;
    expect(start.x + start.width).toBeLessThanOrEqual(row.x + row.width);
    expect(start.y).toBeLessThan(row.y + row.height / 2);
    // Wrapped below the row, which clips it.
    expect(range.y).toBeGreaterThanOrEqual(row.y + row.height - 1);
  }
);

appTest(
  "the calendar's scroll position persists, and starts near the current hour",
  { tag: ["@CAL-19"] },
  async ({ app }) => {
    await openCalendarMode(app);
    const grid = app.getByLabel("Time grid", { exact: true });
    const scrollTop = () => grid.evaluate((el) => el.scrollTop);
    const hour = await app.evaluate(() => new Date().getHours());
    const smartStart = Math.max(7, hour - 1);
    const saved = () => app.evaluate(() => localStorage.getItem("pikos:calendarScrollHour"));

    await appTest.step("CAL-19 with nothing saved it opens near the current hour", async () => {
      // The last hour before the folded evening band is as far as the grid scrolls.
      await expect(gutterLabel(app, Math.min(smartStart, 21))).toBeInViewport();
      await expect.poll(saved).not.toBeNull();
    });

    let parked = 0;

    await appTest.step("CAL-19 a scroll survives switching panels", async () => {
      const opened = await saved();
      // Parked far from where a fresh open lands, so a lost position can't pass.
      if (smartStart <= 10) {
        await grid.evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
      } else {
        await gutterLabel(app, 8).evaluate((label) => label.scrollIntoView({ block: "start" }));
      }
      parked = await scrollTop();
      await expect.poll(saved).not.toBe(opened);

      await app.getByRole("button", { name: "Show page" }).click();
      await openCalendarMode(app);
      await expect.poll(async () => Math.abs((await scrollTop()) - parked)).toBeLessThan(2);
    });

    await appTest.step("CAL-19 the scroll survives a relaunch", async () => {
      await app.reload();
      await openCalendarMode(app);
      await expect.poll(async () => Math.abs((await scrollTop()) - parked)).toBeLessThan(2);
    });
  }
);

appTest(
  "an all-day page from next week stays out of this week",
  { tag: ["@CAL-13:2"] },
  async ({ app }) => {
    await openCalendarMode(app);
    const chip = calendarOf(app).getByRole("button", { name: "Offsite" });
    await app.getByLabel("Next week", { exact: true }).click();
    await allDayCells(app).first().click();
    await nameTitle(app, "Offsite");
    await expect(chip).toHaveCount(1);

    await app.getByLabel("Previous week", { exact: true }).click();
    await expect(allDayCells(app).first()).toBeVisible();
    await expect(chip).toHaveCount(0);
  }
);

appTest(
  "a page starting at midnight sits on its own day only",
  { tag: ["@CAL-01:2"] },
  async ({ app }) => {
    await openCalendarMode(app);
    await quickAdd(app, `Shift change ${await lastDayOfWeek(app)} at 12am`);
    // Both ends of the day fold into bands by default, and a folded block is a pill with no title.
    for (const band of [/^Expand 12am to/, /^Expand .* to 12am$/]) {
      await app.getByRole("button", { name: band }).first().click();
    }
    // The day before's column ends where this one starts; the page belongs to its own day alone.
    // With no end it has no length, so its label is a time, not a range.
    await expect(calendarOf(app).getByRole("button", { name: /^Shift change,/ })).toHaveCount(1);
    await expect(
      calendarOf(app).getByRole("button", { name: /^Shift change, 12am, / })
    ).toBeVisible();
  }
);

appTest(
  "a block's typed title reads tags, priority, folder and a repeat, and keeps its slot",
  { tag: ["@CAL-27"] },
  async ({ app }) => {
    await createFolder(app, "Team");
    await openCalendarMode(app);
    const wednesday = calendarOf(app).getByLabel(/^All-day events, Wednesday /);
    await centreInView(gutterLabel(app, 14));
    await app.mouse.click(await centerX(wednesday), (await hourLineY(app, 14)) + INTO_THE_HOUR);
    await nameTitle(app, "Standup tomorrow #work !high ~Team every weekday");
    const blocks = calendarOf(app).getByRole("button", { name: /^Standup tomorrow, 2/ });

    await appTest.step(
      "CAL-27 it's titled Standup tomorrow, on its slot's day and time",
      async () => {
        await expect(blocks.first()).toBeVisible();
        const x = await centerX(blocks.first());
        const column = await wednesday.boundingBox();
        expect(x).toBeGreaterThan(column!.x);
        expect(x).toBeLessThan(column!.x + column!.width);
      }
    );

    await appTest.step("CAL-27 it repeats every weekday from its slot", async () => {
      await expect(blocks).toHaveCount(3);
    });

    await appTest.step("CAL-27 it takes the tag, priority and folder", async () => {
      await app.waitForTimeout(2 * CLICK_EATEN_AFTER_RELEASE_MS);
      await app.getByRole("button", { name: "Show page" }).click();
      await sidebarRow(app.getByRole("group", { name: "Views and folders" }), "Team").click();
      await app.locator("[data-page-list-item]").filter({ hasText: "Standup tomorrow" }).click();
      await expect(app.getByLabel("Page title")).toHaveText("Standup tomorrow");
      await expect(app.getByRole("button", { name: "Tags: work" })).toBeVisible();
      await expect(app.getByRole("button", { name: "Priority: High" })).toBeVisible();
      await expect(app.getByRole("button", { name: "Folder: Team" })).toBeVisible();
      await expect(app.getByRole("button", { name: /^Repeat: .*weekday/i })).toBeVisible();
    });
  }
);

/** Puts a new page on Wednesday at the hour, its title field open. */
async function newPageOnWednesday(app: Page, hour: number) {
  const wednesday = calendarOf(app).getByLabel(/^All-day events, Wednesday /);
  await centreInView(gutterLabel(app, hour));
  await app.mouse.click(await centerX(wednesday), (await hourLineY(app, hour)) + INTO_THE_HOUR);
  const titleInput = app.getByPlaceholder("Untitled");
  await expect(titleInput).toBeFocused();
  return titleInput;
}

appTest(
  "a block previews what its typed title was read as, and stays put until it's committed",
  { tag: ["@CAL-44:2"] },
  async ({ app }) => {
    await createFolder(app, "Team");
    await openCalendarMode(app);
    const title = await newPageOnWednesday(app, 14);
    const popover = app.getByRole("dialog");
    const blocks = calendarOf(app).getByRole("button", { name: /^Standup 3pm, 2/ });

    await title.pressSequentially("Standup 3pm ~Team !high every friday");
    await expect(popover.getByRole("button", { name: /^Repeat: .*Friday/i })).toBeVisible();
    await expect(popover.getByRole("button", { name: "Folder: Team" })).toBeVisible();
    await expect(popover.getByRole("button", { name: "Priority: High" })).toBeVisible();
    await expect(title).toHaveValue("Standup 3pm ~Team !high every friday");
    for (const word of ["~Team", "!high", "every friday"]) {
      await expect(popover.locator("[data-token]", { hasText: word })).toBeVisible();
    }

    await expect(blocks).toHaveCount(1);
    await expect(blocks).toHaveAccessibleName(/Wednesday.*repeats/);
    await expect(blocks.getByLabel("Repeat")).toBeVisible();

    await app.keyboard.press("Enter");
    await expect(blocks).toHaveAccessibleName(/Friday.*repeats/);
  }
);

appTest(
  "every way of closing a block's popover saves the title as it was read",
  { tag: ["@CAL-44:2"] },
  async ({ app }) => {
    await openCalendarMode(app);
    const closes: [string, number, () => Promise<void>][] = [
      ["Escape", 10, () => app.keyboard.press("Escape")],
      ["Outside", 12, () => app.mouse.click(5, 5)],
      ["Switching", 14, () => app.getByRole("button", { name: "Next week" }).click()],
      ["Opening", 16, () => app.getByRole("button", { name: "Open page" }).click()],
    ];

    for (const [name, hour, close] of closes) {
      await appTest.step(name, async () => {
        const title = await newPageOnWednesday(app, hour);
        await title.pressSequentially(`${name} it #work`);
        await close();
        await expect(title).toHaveCount(0);

        await flushWrites(app);
        const pages = await bridgeCall<{ tags: string[]; title: string }[]>(app, "list_pages", {});
        expect(pages).toContainEqual(
          expect.objectContaining({ tags: ["work"], title: `${name} it` })
        );
      });
    }
  }
);

appTest(
  "the current-time line sits at the time on the grid, and is current back from the editor",
  { tag: ["@CAL-14:3", "@CAL-31"] },
  async ({ app }) => {
    appTest.setTimeout(100_000);
    const startsAt = await app.evaluate(() => {
      const now = new Date();
      return { hour: now.getHours(), minute: now.getMinutes() };
    });
    appTest.skip(startsAt.hour === 23 && startsAt.minute >= 58, "the line would wrap to tomorrow");
    await quickAdd(app, "Notes for later");
    await openCalendarMode(app);
    for (const band of [/^Expand 12am to/, /^Expand .* to 12am$/]) {
      await app.getByRole("button", { name: band }).first().click();
    }
    const line = calendarOf(app).getByRole("separator", { name: "Current time" });
    await centreInView(gutterLabel(app, startsAt.hour));
    const lineY = async () => {
      const box = await line.boundingBox();
      if (!box) throw new Error("no current-time line");
      return box.y;
    };
    let first = 0;

    await appTest.step("CAL-14 it sits on the line for the current time", async () => {
      const now = await app.evaluate(() => {
        const d = new Date();
        return d.getHours() + d.getMinutes() / 60;
      });
      const hour = Math.floor(now);
      // Measured off labels clear of the grid's top: "12 AM" sits below its line so it isn't cut off.
      const ref = hour < 22 ? hour + 1 : hour - 1;
      const refY = await hourLineY(app, ref);
      const pitch = (await hourLineY(app, ref + 1)) - refY;
      const top = refY + (hour - ref) * pitch;
      first = await lineY();
      expect(Math.abs(first - (top + (now - hour) * pitch))).toBeLessThan(3);
    });

    await appTest.step(
      "CAL-14 today's line is 2pt with an 8pt dot, and only today's column draws one",
      async () => {
        const todayLine = (await line.locator('[data-now-line="today"]').boundingBox())!;
        const dot = (await line.locator("[data-now-dot]").boundingBox())!;
        expect(Math.round(todayLine.height)).toBe(2);
        expect(Math.round(dot.width)).toBe(8);
        expect(Math.round(dot.height)).toBe(8);
        expect(Math.abs(dot.x + dot.width / 2 - todayLine.x)).toBeLessThan(1);

        const timeGrid = calendarOf(app).locator('[aria-label="Time grid"]');
        expect(await timeGrid.getByRole("group").count()).toBeGreaterThan(1);
        await expect(timeGrid.locator("[data-now-line]")).toHaveCount(1);
        const today = await app.evaluate(() =>
          new Date().toLocaleDateString("en-US", { day: "numeric", month: "long", weekday: "long" })
        );
        const todayColumn = timeGrid.getByRole("group", {
          exact: true,
          name: today.replace(",", ""),
        });
        await expect(todayColumn.locator('[data-now-line="today"]')).toHaveCount(1);
        const column = (await todayColumn.boundingBox())!;
        expect(todayLine.x + todayLine.width).toBeCloseTo(column.x + column.width - 2, 0);
      }
    );

    await appTest.step(
      "CAL-31 back from the editor after the minute turns, it is at the new time at once",
      async () => {
        const minute = () => app.evaluate(() => new Date().getMinutes());
        const leftAt = await minute();
        await openEditorForPage(app, "Notes for later");
        await expect(calendarOf(app)).toBeHidden();
        await expect.poll(minute, { intervals: [1_000], timeout: 75_000 }).not.toBe(leftAt);

        await openCalendarMode(app);
        expect(await lineY()).toBeGreaterThan(first);
      }
    );
  }
);

appTest(
  "the current-time line passes under a block rather than through its title",
  { tag: ["@CAL-14:3"] },
  async ({ app }) => {
    // The block is centred on the line, so the line crosses its middle at any minute: a block
    // from the top of the hour left the line under its bottom edge late in the hour.
    const now = await app.evaluate(() => new Date().getHours() * 60 + new Date().getMinutes());
    appTest.skip(now >= 23 * 60 + 50, "a block around the line would cross midnight");
    const start = Math.max(0, now - 30);
    const length = Math.min(24 * 60 - 1, now + 30) - start;
    const hour = Math.floor(now / 60);
    const clock = `${Math.floor(start / 60) % 12 || 12}:${String(start % 60).padStart(2, "0")}${start < 720 ? "am" : "pm"}`;
    await quickAdd(app, `Deep work today at ${clock} for ${length}m`);
    await openCalendarMode(app);
    for (const band of [/^Expand 12am to/, /^Expand .* to 12am$/]) {
      await app.getByRole("button", { name: band }).first().click();
    }
    const block = calendarOf(app).getByRole("button", { name: /^Deep work, / });
    const line = calendarOf(app).getByRole("separator", { name: "Current time" });
    await centreInView(gutterLabel(app, hour));
    await expect(block).toBeVisible();
    const blockBox = (await block.boundingBox())!;
    const lineBox = (await line.boundingBox())!;

    // The line ignores the pointer, so it is made hit-testable to ask which of the two paints on
    // top. Late in the day the block sits low enough for the Quick Add toast to cover both.
    const blockIsOnTop = await line.evaluate(
      (el, point) => {
        const separator = el as HTMLElement;
        separator.style.pointerEvents = "auto";
        for (const child of separator.children) (child as HTMLElement).style.pointerEvents = "auto";
        const stack = document.elementsFromPoint(point.x, point.y);
        const blockAt = stack.findIndex((hit) => hit.closest("[data-cal-page-id]"));
        const lineAt = stack.findIndex((hit) => separator.contains(hit));
        const isBothHit = blockAt !== -1 && lineAt !== -1;

        return isBothHit && blockAt < lineAt;
      },
      { x: blockBox.x + blockBox.width / 2, y: lineBox.y + lineBox.height / 2 }
    );

    expect(blockIsOnTop).toBe(true);
  }
);

async function setCalendarTextSize(app: Page, size: number) {
  await app.getByRole("button", { exact: true, name: "Settings" }).click();
  await app.getByRole("button", { exact: true, name: "Calendar" }).click();
  await app.getByRole("button", { name: /^Calendar text size:/ }).click();
  await app.getByRole("button", { exact: true, name: String(size) }).click();
  await expect(app.getByRole("button", { name: `Calendar text size: ${size}` })).toBeVisible();
  await closeSettings(app);
  await openCalendarMode(app);
}

appTest(
  "the all-day strip grows with the calendar text size, and a dragged height shows the same rows",
  { tag: ["@CAL-22"] },
  async ({ app }) => {
    for (const title of ["Alpha day", "Bravo day", "Charlie day"])
      await quickAdd(app, `${title} today`);
    await openCalendarMode(app);
    const strip = calendarOf(app).getByRole("group", { name: "All-day events" });
    const handle = calendarOf(app).getByRole("separator", { name: "Resize all-day section" });
    const bars = ["Alpha day", "Bravo day", "Charlie day"].map((name) =>
      calendarOf(app).getByRole("button", { name: new RegExp(`^${name}, all day, `) })
    );
    const stripHeight = async () => (await strip.boundingBox())!.height;
    async function rowsShown() {
      const box = (await strip.boundingBox())!;
      let shown = 0;
      for (const bar of bars) {
        const b = await bar.boundingBox();
        if (b && b.y >= box.y - 1 && b.y + b.height <= box.y + box.height + 1) shown++;
      }
      return shown;
    }
    async function dragHandle(dy: number) {
      const box = (await handle.boundingBox())!;
      await drag(
        app,
        { x: box.x + box.width / 2, y: box.y + 1 },
        { x: box.x + box.width / 2, y: box.y + 1 + dy }
      );
    }

    await dragHandle(-400);
    const smallest = await stripHeight();
    await dragHandle(600);
    const tallest = await stripHeight();
    await expect.poll(rowsShown).toBe(3);

    await appTest.step(
      "CAL-22 at the largest text size every all-day row still shows",
      async () => {
        await setCalendarTextSize(app, 28);
        await expect.poll(stripHeight).toBeGreaterThan(tallest);
        await expect.poll(rowsShown).toBe(3);
      }
    );

    await appTest.step("CAL-22 its drag limits grow with it", async () => {
      await dragHandle(600);
      expect(await stripHeight()).toBeGreaterThan(tallest);
      await dragHandle(-800);
      expect(await stripHeight()).toBeGreaterThan(smallest);
    });

    await appTest.step(
      "CAL-22 a height dragged at one size shows the same rows at another",
      async () => {
        await dragHandle(600);
        const bottoms: number[] = [];
        for (const bar of bars) {
          const b = (await bar.boundingBox())!;
          bottoms.push(b.y + b.height);
        }
        bottoms.sort((a, b) => a - b);
        const box = (await strip.boundingBox())!;
        await dragHandle((bottoms[1]! + bottoms[2]!) / 2 - (box.y + box.height));
        await expect.poll(rowsShown).toBe(2);
        await setCalendarTextSize(app, 14);
        await expect.poll(rowsShown).toBe(2);
      }
    );
  }
);

/** The height of the box that clips a one-line title, in ems. */
function titleBoxEms(title: Locator) {
  return title.evaluate(
    (el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).fontSize)
  );
}

/** The system font's letters, descenders included, take this much of a line. */
const LETTERS_EMS = 1.19;

/** A box's corner radius as a share of its width: at a half it draws as a circle. */
function cornerShare(box: Locator) {
  return box.evaluate((el) => {
    const radius = getComputedStyle(el).borderTopLeftRadius;
    const isShare = radius.endsWith("%");

    return isShare
      ? parseFloat(radius) / 100
      : parseFloat(radius) / el.getBoundingClientRect().width;
  });
}

appTest(
  "calendar titles, checkboxes and the folded hours keep their shape at every text size",
  { tag: ["@CAL-43"] },
  async ({ app }) => {
    await quickAdd(app, "Strategy day today");
    await openCalendarMode(app);
    const bar = calendarOf(app).getByRole("button", { name: /^Strategy day, all day, / });
    const month = app.getByRole("region", { name: "Month calendar" });
    const chip = month.getByRole("button", { exact: true, name: "Strategy day" });

    for (const size of [10, 14, 28]) {
      await setCalendarTextSize(app, size);

      await appTest.step(`CAL-43 at ${size} both folded bands show their arrow whole`, async () => {
        for (const name of [/^Expand 12am to/, /^Expand .* to 12am$/]) {
          const band = calendarOf(app).getByRole("button", { name }).first();
          const [first, arrow, last] = await Promise.all([
            boxOf(band.locator("span").first()),
            boxOf(band.locator("svg")),
            boxOf(band.locator("span").last()),
          ]);
          const outer = await boxOf(band);
          expect.soft(arrow.height).toBeGreaterThan(size / 2);
          expect.soft(arrow.y).toBeGreaterThanOrEqual(first.y + first.height - 1);
          expect.soft(arrow.y + arrow.height).toBeLessThanOrEqual(last.y + 1);
          expect.soft(last.y + last.height).toBeLessThanOrEqual(outer.y + outer.height + 1);
        }
      });

      await appTest.step(`CAL-43 at ${size} an all-day bar's title and checkbox`, async () => {
        expect
          .soft(await titleBoxEms(bar.getByText("Strategy day")))
          .toBeGreaterThanOrEqual(LETTERS_EMS);
        expect.soft(await cornerShare(bar.locator(".task-checkbox"))).toBeLessThan(0.33);
      });

      await appTest.step(`CAL-43 at ${size} a month chip's title and checkbox`, async () => {
        await app.keyboard.press("m");
        expect
          .soft(await titleBoxEms(chip.getByText("Strategy day")))
          .toBeGreaterThanOrEqual(LETTERS_EMS);
        expect.soft(await cornerShare(chip.locator(".task-checkbox"))).toBeLessThan(0.33);
        await app.keyboard.press("w");
      });
    }
  }
);

appTest(
  "at the densest step a 15- and a 30-minute page back to back are as tall as their time and stack",
  { tag: ["@CAL-23"] },
  async ({ app }) => {
    await app.setViewportSize({ height: 480, width: 1280 });
    await pickDensity(app, "Tight");
    await quickAdd(app, "Coffee today 9am for 15m");
    await quickAdd(app, "Sync with the design team today 9:15am for 30m");
    await openCalendarMode(app);
    await centreInView(gutterLabel(app, 9));
    const coffee = calendarOf(app).getByRole("button", { name: /^Coffee, / });
    const sync = calendarOf(app).getByRole("button", { name: /^Sync with the design team, / });
    const pitch = (await hourLineY(app, 10)) - (await hourLineY(app, 9));
    const coffeeBox = (await coffee.boundingBox())!;
    const syncBox = (await sync.boundingBox())!;

    await appTest.step("CAL-23 each block is as tall as its time", () => {
      expect(Math.abs(coffeeBox.height - pitch / 4)).toBeLessThan(2);
      expect(Math.abs(syncBox.height - pitch / 2)).toBeLessThan(2);
    });

    await appTest.step("CAL-23 they stack rather than sit side by side", () => {
      expect(Math.abs(syncBox.x - coffeeBox.x)).toBeLessThan(2);
      expect(Math.abs(syncBox.width - coffeeBox.width)).toBeLessThan(2);
      expect(Math.abs(syncBox.y - (coffeeBox.y + coffeeBox.height))).toBeLessThan(2);
    });

    await appTest.step(
      "CAL-23 a short block ends its title's line with its time, in letters no taller than it",
      async () => {
        const line = (await coffee.locator("[data-block-line]").boundingBox())!;
        const title = (await coffee.getByText("Coffee", { exact: true }).boundingBox())!;
        const time = (await coffee.getByText("9am", { exact: true }).boundingBox())!;
        expect(Math.abs(time.y - title.y)).toBeLessThan(title.height / 2);
        expect(Math.abs(time.x + time.width - (line.x + line.width))).toBeLessThan(2);
        const fontSize = await coffee
          .getByText("Coffee", { exact: true })
          .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(fontSize).toBeLessThanOrEqual(coffeeBox.height);
      }
    );

    await appTest.step("CAL-23 a title too long to share its line drops the time", async () => {
      const line = (await sync.locator("[data-block-line]").boundingBox())!;
      const time = (await sync.getByText("9:15am", { exact: true }).boundingBox())!;
      expect(time.y + time.height / 2).toBeGreaterThan(line.y + line.height);
    });
  }
);

appTest(
  "a density stored by the last release as Compact or Spacious keeps its hour height and step",
  { tag: ["@CAL-24"] },
  async ({ app }) => {
    await app.setViewportSize({ height: 480, width: 1280 });
    const hourPitch = async () => (await hourLineY(app, 10)) - (await hourLineY(app, 9));
    const settings = app.getByRole("region", { name: "Settings" });

    for (const [preset, height, step] of [
      ["compact", 40, "Compact"],
      ["spacious", 88, "Spacious"],
    ] as const) {
      await appTest.step(
        `CAL-24 ${preset} keeps ${height}px an hour and reads as step ${step}`,
        async () => {
          await app.evaluate((stored) => {
            localStorage.setItem("pikos:calendarDensity", JSON.stringify(stored));
          }, preset);
          await app.reload();
          await openCalendarMode(app);
          await expect.poll(async () => Math.round(await hourPitch())).toBe(height);
          await app.getByRole("button", { exact: true, name: "Settings" }).click();
          await settings.getByRole("button", { exact: true, name: "Calendar" }).click();
          await expect(
            settings.getByRole("button", { name: `Calendar density: ${step}` })
          ).toBeVisible();
          await closeSettings(app);
        }
      );
    }
  }
);

/** Whether the pointer shows a resize cursor just above a block's bottom edge. */
function resizeCursorAtBottom(block: Locator) {
  return block.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const target = document.elementFromPoint(box.x + box.width / 2, box.bottom - 2);
    return target ? getComputedStyle(target).cursor === "row-resize" : false;
  });
}

const opacity = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).opacity);

appTest(
  "a page cut off from its calendar is drawn at full strength; a synced one keeps its icon and no handles",
  { tag: ["@CAL-26"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "CAL-26 syncs events through the real writer's server");
    await seedSynced(app);
    await bridgeCall(app, "upstream_discover", {
      calendars: [
        { calendarId: "mock-personal", displayName: "Personal" },
        { calendarId: "mock-work", displayName: "Work" },
        { calendarId: "mock-family", displayName: "Family" },
      ],
    });
    await app.reload();
    await app.getByRole("button", { exact: true, name: "Settings" }).click();
    await app.getByRole("button", { exact: true, name: "Calendar accounts" }).click();
    await app.getByRole("switch", { name: "Sync Family" }).click();
    await expect(app.getByRole("switch", { name: "Sync Family" })).toBeChecked();
    await closeSettings(app);
    // Three weeks out, on a Saturday the seed's weekly series miss unless today is one, since they
    // repeat on today's weekday; then a Thursday, which only the morning standup shares. The
    // synced page goes the day before, which shares the week whether it starts Sunday or Monday.
    // A week later when any of those days lands on a month's first or last day, where the seed's
    // monthly pages would push the synced chips behind "+1 more" in the month view.
    const out = await app.evaluate(() => {
      const isSaturday = new Date().getDay() === 6;
      const weekday = isSaturday ? 4 : 6;
      const d = new Date();
      d.setDate(d.getDate() + 21);
      let days = 21 + ((weekday - d.getDay() + 7) % 7);
      const edgeOfMonth = (offset: number) => {
        const at = new Date();
        at.setDate(at.getDate() + offset);
        const next = new Date(at);
        next.setDate(at.getDate() + 1);
        return at.getDate() === 1 || next.getDate() === 1;
      };
      while (edgeOfMonth(days - 1) || edgeOfMonth(days) || edgeOfMonth(days + 1)) days += 7;

      return days;
    });
    const day = (await stamp(app, out, "00:00")).slice(0, 10);
    const dayAfter = (await stamp(app, out + 1, "00:00")).slice(0, 10);
    await bridgeCall(app, "upstream_sync", {
      calendar: "Family",
      events: [
        {
          end: await stamp(app, out, "21:00"),
          start: await stamp(app, out, "20:00"),
          timezone: "America/New_York",
          title: "Swim meet",
        },
        { end: dayAfter, start: day, title: "Field day" },
      ],
    });
    await bridgeCall(app, "upstream_sync", {
      calendar: "Personal",
      events: [
        {
          end: await stamp(app, out - 1, "21:00"),
          start: await stamp(app, out - 1, "20:00"),
          timezone: "America/New_York",
          title: "Garden club",
        },
      ],
    });
    await app.reload();
    await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
    const folder = sidebarCalendarRow(
      app.getByRole("group", { name: "Views and folders" }),
      "Family"
    );
    await folder.click();
    for (const title of ["Swim meet", "Field day"]) {
      await app.locator("[data-page-list-item]").filter({ hasText: title }).click();
      await app.getByRole("textbox", { name: "Page content" }).click();
      await app.keyboard.type("Ours now.");
      await flushWrites(app);
    }
    await app.getByRole("button", { exact: true, name: "Settings" }).click();
    await app.getByRole("button", { exact: true, name: "Calendar accounts" }).click();
    await app.getByRole("switch", { name: "Sync Family" }).click();
    await app
      .getByRole("alertdialog", { name: "Turn Family off?" })
      .getByRole("button", { name: "Turn off" })
      .click();
    await expect(app.getByRole("switch", { name: "Sync Family" })).not.toBeChecked();
    await closeSettings(app);

    await openCalendarMode(app);
    const block = calendarOf(app).getByRole("button", { name: /^Swim meet, / });
    const bar = calendarOf(app).getByRole("button", { name: /^Field day, all day, / });
    const synced = calendarOf(app).getByRole("button", { name: /^Garden club, / });
    for (let i = 0; i < 6 && (await block.count()) === 0; i++) {
      await app.getByRole("button", { exact: true, name: "Next week" }).click();
      await expect(calendarOf(app)).toHaveAttribute("aria-busy", "false");
    }
    await app.mouse.move(0, 0);
    // The blocks run 8 to 9 PM and the checks read their bottom edge, so 9 PM has to be in
    // view, centred.
    await centreInView(gutterLabel(app, 21));

    await appTest.step(
      "CAL-26 on the week grid and as an all-day bar it's at full strength",
      async () => {
        await expect(block).toBeVisible();
        expect(await opacity(block)).toBe("1");
        expect(await opacity(bar)).toBe("1");
        expect(await resizeCursorAtBottom(block)).toBe(true);
      }
    );

    await appTest.step("CAL-26 a synced page keeps its sync icon and no drag handles", async () => {
      await centreInView(synced);
      await expect(
        synced.getByRole("img", { name: "Synced from external calendar" })
      ).toBeVisible();
      expect(await resizeCursorAtBottom(synced)).toBe(false);
    });

    await appTest.step("CAL-26 as a month chip it's at full strength", async () => {
      await app.keyboard.press("m");
      const month = app.getByRole("region", { name: "Month calendar" });
      await expect(month).toBeVisible();
      for (const chip of [
        month.getByRole("button", { name: /^Swim meet/ }).first(),
        month.getByRole("button", { name: /^Field day/ }).first(),
      ]) {
        await expect(chip).toBeVisible();
        expect(await opacity(chip)).toBe("1");
      }
    });
  }
);

const decoration = (locator: Locator) =>
  locator.evaluate((el) => getComputedStyle(el).textDecorationLine);

appTest(
  "a done page fades without a strike through, and a past page not yet done stays at full strength",
  { tag: ["@CAL-33"] },
  async ({ app }) => {
    await openCalendarMode(app);
    // Every day of last week has passed, so each page made there has ended. One a day, so the
    // month view has room for each chip.
    await app.getByLabel("Previous week", { exact: true }).click();
    await centreInView(gutterLabel(app, 10));
    for (const [day, hour, title] of [
      [0, 9, "Retro"],
      [1, 11, "Planning"],
    ] as const) {
      await app.mouse.click(
        await centerX(allDayCells(app).nth(day)),
        (await hourLineY(app, hour)) + INTO_THE_HOUR
      );
      await nameTitle(app, title);
    }
    await allDayCells(app).nth(2).click();
    await nameTitle(app, "Offsite");
    const retro = calendarOf(app).getByRole("button", { name: /^Retro, / });
    const planning = calendarOf(app).getByRole("button", { name: /^Planning, / });
    const offsite = calendarOf(app).getByRole("button", { name: /^Offsite, all day/ });
    await clickBlockCheckbox(planning, "Planning");
    await expect(planning).toHaveAccessibleName(/, done$/);
    await clickBlockCheckbox(offsite, "Offsite");
    await expect(offsite).toHaveAccessibleName(/, done$/);
    await app.mouse.move(0, 0);

    await appTest.step("CAL-33 a past page that isn't done is at full strength", async () => {
      await expect.poll(() => opacity(retro)).toBe("1");
      expect(await decoration(retro.getByText("Retro", { exact: true }))).toBe("none");
    });

    await appTest.step(
      "CAL-33 a done block and a done all-day bar are faded, not struck through",
      async () => {
        await expect.poll(() => opacity(planning)).toBe("0.5");
        expect(await decoration(planning.getByText("Planning", { exact: true }))).toBe("none");
        await expect.poll(() => opacity(offsite)).toBe("0.5");
        expect(await decoration(offsite)).toBe("none");
      }
    );

    await appTest.step("CAL-33 the month view's chips read the same", async () => {
      await app.keyboard.press("m");
      const month = app.getByRole("region", { name: "Month calendar" });
      await expect(month).toBeVisible();
      const chip = (title: string) => month.getByRole("button", { name: new RegExp(`^${title}`) });
      await expect.poll(() => opacity(chip("Retro"))).toBe("1");
      for (const title of ["Planning", "Offsite"]) {
        await expect.poll(() => opacity(chip(title))).toBe("0.5");
        expect(await decoration(chip(title))).toBe("none");
      }
    });
  }
);

/** Month view on next month, whose second to fifth rows are wholly its own days and all ahead of
 *  today, so a quick-added date can't be read as next year's. */
async function openNextMonth(app: Page) {
  await openCalendarMode(app);
  await app.keyboard.press("m");
  const month = app.getByRole("region", { name: "Month calendar" });
  const cells = month.getByLabel(/^Events on /);
  const before = await cells.nth(10).getAttribute("aria-label");
  await app.getByRole("button", { name: "Next month" }).click();
  await expect(cells.nth(10)).not.toHaveAttribute("aria-label", before ?? "");

  /** "Mar 10" for the cell at `index`, as Quick Add reads a date. */
  async function dateOf(index: number) {
    const label = (await cells.nth(index).getAttribute("aria-label")) ?? "";
    const day = parse(label.replace("Events on ", ""), "EEEE MMMM d, yyyy", new Date());
    return format(day, "MMM d");
  }

  return { cells, dateOf, month };
}

async function centre(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("nothing to aim at");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

appTest(
  "a month chip drags to another day, keeping its time, its length, and asking for a repeat",
  { tag: ["@CAL-34"] },
  async ({ app }) => {
    const { cells, dateOf } = await openNextMonth(app);
    const chipIn = (index: number, name: string) =>
      cells.nth(index).getByRole("button", { exact: true, name });

    await appTest.step("CAL-34 a 9 AM page lands on the day it's let go, still at 9", async () => {
      await quickAdd(app, `Dentist ${await dateOf(15)} 9am`);
      await expect(chipIn(15, "Dentist 9:00am")).toBeVisible();
      await drag(app, await centre(chipIn(15, "Dentist 9:00am")), await centre(cells.nth(18)));
      await expect(chipIn(18, "Dentist 9:00am")).toBeVisible();
      await expect(chipIn(15, "Dentist 9:00am")).toHaveCount(0);
    });

    await appTest.step("CAL-34 a three-day bar held by its last day moves one day on", async () => {
      await quickAdd(app, `Offsite ${await dateOf(8)} through ${await dateOf(10)}`);
      const bar = chipIn(8, "Offsite");
      await expect(bar).toBeVisible();
      const barY = (await centre(bar)).y;
      await drag(
        app,
        { x: (await centre(cells.nth(10))).x, y: barY },
        { x: (await centre(cells.nth(11))).x, y: barY }
      );
      await expect(chipIn(9, "Offsite")).toBeVisible();
      await expect(chipIn(8, "Offsite")).toHaveCount(0);
      const cellWidth = (await cells.nth(9).boundingBox())?.width ?? 0;
      const barWidth = (await chipIn(9, "Offsite").boundingBox())?.width ?? 0;
      expect(barWidth).toBeGreaterThan(2.5 * cellWidth);
      expect(barWidth).toBeLessThan(3.5 * cellWidth);
    });

    await appTest.step(
      "CAL-34 a later date of a repeating page asks which dates move",
      async () => {
        await quickAdd(app, "Standup every day 8am");
        await expect(chipIn(22, "Standup 8:00am, repeats daily")).toBeVisible();
        await drag(
          app,
          await centre(chipIn(22, "Standup 8:00am, repeats daily")),
          await centre(cells.nth(23))
        );
        const ask = app.getByRole("alertdialog", { name: "Move “Standup”?" });
        await expect(ask).toBeVisible();
        await expect(ask.getByRole("button", { name: "All dates" })).toBeVisible();
        await expect(ask.getByRole("button", { name: "This and following dates" })).toBeVisible();
        await ask.getByRole("button", { name: "This date" }).click();
        await expect(chipIn(22, "Standup 8:00am, repeats daily")).toHaveCount(0);
        await expect(chipIn(23, "Standup 8:00am, repeats daily")).toHaveCount(1);
        await expect(chipIn(23, "Standup 8:00am")).toHaveCount(1);
      }
    );
  }
);

appTest(
  "a page dragged from the list onto a month day lands there, keeping its time",
  { tag: ["@CAL-35"] },
  async ({ app }) => {
    await quickAdd(app, "Call the bank today 2pm");
    await quickAdd(app, "Draft the brief");
    const { cells } = await openNextMonth(app);
    const row = (title: string) => app.locator("[data-page-list-item]").filter({ hasText: title });

    await appTest.step("CAL-35 the day under the pointer lights up", async () => {
      const from = await centre(row("Call the bank"));
      const to = await centre(cells.nth(16));
      await app.mouse.move(from.x, from.y);
      await app.mouse.down();
      await app.mouse.move(from.x, from.y + 16, { steps: 4 });
      await app.mouse.move(to.x, to.y, { steps: 10 });
      await expect(cells.nth(16)).toHaveAttribute("data-drop-target", "true");
      await expect(cells.nth(17)).not.toHaveAttribute("data-drop-target");
      await app.mouse.up();
    });

    await appTest.step("CAL-35 a timed page lands on the day at its own time", async () => {
      await expect(
        cells.nth(16).getByRole("button", { exact: true, name: "Call the bank 2:00pm" })
      ).toBeVisible();
      await expect(cells.nth(16)).not.toHaveAttribute("data-drop-target");
    });

    await appTest.step("CAL-35 a page with no date lands all day", async () => {
      await drag(app, await centre(row("Draft the brief")), await centre(cells.nth(17)));
      await expect(
        cells.nth(17).getByRole("button", { exact: true, name: "Draft the brief" })
      ).toBeVisible();
    });
  }
);

appTest(
  "a calendar opened after a relaunch draws its completed pages with its first frame",
  { tag: ["@CAL-08"] },
  async ({ app, storage }) => {
    appTest.skip(
      storage !== "bridge",
      "CAL-08 reloads, and the mock keeps nothing across a reload"
    );
    const titles = ["Ship report", "Water plants", "Pay rent"];
    await quickAdd(app, "Ship report today 9am");
    await quickAdd(app, "Water plants today 11am");
    await quickAdd(app, "Pay rent today");
    for (const title of titles) {
      await app.getByRole("checkbox", { name: `Complete ${title}` }).click();
    }
    await flushWrites(app);
    await app.reload();
    await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
    // The hidden calendar preloads its week at launch; a click inside that first fetch, which a slow
    // runner's bridge stretches past a few frames, is no relaunch a person makes.
    await app.waitForLoadState("networkidle");

    const frames = await app.evaluate(
      () =>
        new Promise<number[]>((resolve) => {
          const seen: number[] = [];
          const until = performance.now() + 1500;
          const frame = () => {
            const grid = document.querySelector('[role="region"][aria-label="Week calendar"]');
            if (grid) seen.push(grid.querySelectorAll('button[aria-label$=", done"]').length);
            if (performance.now() < until) requestAnimationFrame(frame);
            else resolve(seen);
          };
          requestAnimationFrame(frame);
          document.querySelector<HTMLButtonElement>('button[aria-label="Show calendar"]')!.click();
        })
    );

    expect(frames.length).toBeGreaterThan(0);
    expect(frames.filter((count) => count !== titles.length)).toEqual([]);
  }
);

appTest(
  "a multi-day page draws one unbroken bar in each month row it crosses",
  { tag: ["@CAL-10"] },
  async ({ app }) => {
    await openCalendarMode(app);
    const columns = allDayCells(app);
    const first = await boxOf(columns.first());
    const last = await boxOf(columns.last());
    const middleOf = (box: typeof first) => ({
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
    });
    await drag(app, middleOf(first), middleOf(last));
    await nameTitle(app, "Field trip");

    await app.keyboard.press("m");
    const month = app.getByRole("region", { name: "Month calendar" });
    const bars = month.getByRole("button", { exact: true, name: "Field trip" });
    await expect(bars).toHaveCount(1);
    const days = month.getByLabel(/^Events on /);
    const SECOND_WEEKS_WEDNESDAY = 10;
    const from = await boxOf(bars);
    const grabbedAt = { x: from.x + 20, y: from.y + from.height / 2 };
    await drag(app, grabbedAt, middleOf(await boxOf(days.nth(SECOND_WEEKS_WEDNESDAY))));

    await appTest.step("CAL-10 one bar a week row, from its first day to its last", async () => {
      await expect(bars).toHaveCount(2);
      const DAYS = 7;
      const rowsOfDays = [
        [SECOND_WEEKS_WEDNESDAY, 2 * DAYS - 1],
        [2 * DAYS, SECOND_WEEKS_WEDNESDAY + DAYS - 1],
      ] as const;
      for (const [row, [start, end]] of rowsOfDays.entries()) {
        const bar = await boxOf(bars.nth(row));
        const startDay = await boxOf(days.nth(start));
        const endDay = await boxOf(days.nth(end));
        const CELL_INSET = 6;
        expect(Math.abs(bar.x - startDay.x)).toBeLessThanOrEqual(CELL_INSET);
        expect(Math.abs(bar.x + bar.width - (endDay.x + endDay.width))).toBeLessThanOrEqual(
          CELL_INSET
        );
        expect(bar.y).toBeGreaterThan(startDay.y);
        expect(bar.y + bar.height).toBeLessThanOrEqual(startDay.y + startDay.height);
      }
    });

    await appTest.step("CAL-10 nothing cuts across a bar between its days", async () => {
      for (const bar of await bars.all()) {
        const isWhole = await bar.evaluate((el) => {
          const { height, left, right, top } = el.getBoundingClientRect();
          for (let x = left + 2; x < right - 2; x += 4) {
            if (!el.contains(document.elementFromPoint(x, top + height / 2))) return false;
          }
          return true;
        });
        expect(isWhole).toBe(true);
      }
    });
  }
);

/** How many of a clipped title's characters show whole. */
function charactersShown(title: Locator) {
  return title.evaluate((el) => {
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let clip = el;
    while (getComputedStyle(clip).overflowX === "visible" && clip.parentElement)
      clip = clip.parentElement;
    const { bottom, right } = clip.getBoundingClientRect();
    const range = document.createRange();
    let shown = 0;
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      for (let i = 0; i < (text.textContent ?? "").length; i++) {
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        const letter = range.getBoundingClientRect();
        const isInside = letter.right <= right + 0.5 && letter.bottom <= bottom + 0.5;
        if (letter.width > 0 && isInside) shown++;
      }
    }

    return shown;
  });
}

appTest(
  "calendar text at 10 shows more of each title than at 12, and the times stay whole",
  { tag: ["@CAL-16"] },
  async ({ app }) => {
    // Short words, because a title breaks between words: two long ones fill two lines at either size.
    const title = "Plan a trip out for the whole team and its many guests";
    const day = title.replace("trip", "walk");
    await quickAdd(app, `${title} today 9am for 2h`);
    await quickAdd(app, `${day} today`);
    await openCalendarMode(app);
    await expect(allDayCells(app)).toHaveCount(7);

    const measure = async (size: number) => {
      await setCalendarTextSize(app, size);
      const block = calendarOf(app).locator("[data-block-title]").filter({ hasText: title });

      await appTest.step(
        `CAL-16 at ${size} the hours and the block's time show whole`,
        async () => {
          const hours = await Promise.all(
            [9, 10, 11, 12, 13].map((hour) => boxOf(gutterLabel(app, hour)))
          );
          const gutterEnd = (await boxOf(allDayCells(app).first())).x;
          for (const [i, hour] of hours.entries()) {
            const next = hours[i + 1];
            expect(hour.x).toBeGreaterThanOrEqual(0);
            expect(hour.x + hour.width).toBeLessThanOrEqual(gutterEnd);
            if (next) expect(hour.y + hour.height).toBeLessThan(next.y);
          }
          const time = calendarOf(app).getByText(/^9.11am$/);
          await expect(time).toBeVisible();
          expect(await time.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        }
      );

      return {
        allDay: await charactersShown(calendarOf(app).getByText(day)),
        timed: await charactersShown(block),
      };
    };
    const at10 = await measure(10);
    const at12 = await measure(12);

    expect(at12.timed).toBeGreaterThan(5);
    expect(at10.timed).toBeGreaterThan(at12.timed);
    expect(at10.allDay).toBeGreaterThan(at12.allDay);
  }
);
