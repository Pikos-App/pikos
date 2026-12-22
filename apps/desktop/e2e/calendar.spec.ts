import type { Locator, Page } from "@playwright/test";

import {
  test as appTest,
  centreInView,
  clickBlockCheckbox,
  createFolder,
  expect,
  mod,
  openCalendarMode,
  quickAdd,
  slowDoubleClick,
} from "./fixtures";

/** The last visible all-day column, always >= today within the current week, so the page's
 * denormalised scheduledStart isn't stripped by the "next upcoming" filter on past schedules. */
function lastAllDayColumn(app: Page) {
  return app.locator('[aria-label^="All-day events,"]').last();
}

/** Bars render in a sibling overlay, not inside the column's DOM, so assertions scope to the calendar region. */
function calendarRegion(app: Page) {
  return app.getByRole("region", { name: "Week calendar" });
}

appTest("calendar click auto-opens the metadata popover @smoke", async ({ app }) => {
  await openCalendarMode(app);
  await lastAllDayColumn(app).click();

  const titleInput = app.getByPlaceholder("Untitled");
  await expect(titleInput).toBeFocused();
});

appTest("Enter commits typed title and closes popover", { tag: ["@CAL-04:4"] }, async ({ app }) => {
  await openCalendarMode(app);
  await lastAllDayColumn(app).click();

  const titleInput = app.getByPlaceholder("Untitled");
  await titleInput.fill("Release planning");
  await app.keyboard.press("Enter");

  await expect(titleInput).not.toBeVisible();
  await expect(calendarRegion(app).getByText("Release planning")).toBeVisible();
});

appTest(
  "a page named with Enter doesn't reopen its popover when its week is drawn again",
  async ({ app }) => {
    await openCalendarMode(app);
    await lastAllDayColumn(app).click();

    const titleInput = app.getByPlaceholder("Untitled");
    await titleInput.fill("Release planning");
    await app.keyboard.press("Enter");
    await expect(titleInput).not.toBeVisible();

    await app.getByRole("button", { exact: true, name: "Next week" }).click();
    await app.getByRole("button", { exact: true, name: "Previous week" }).click();

    await expect(calendarRegion(app).getByText("Release planning")).toBeVisible();
    await expect(app.getByRole("dialog")).toHaveCount(0);
  }
);

appTest("right-clicking a new block before naming it keeps the page", async ({ app }) => {
  await openCalendarMode(app);
  await lastAllDayColumn(app).click();
  await expect(app.getByPlaceholder("Untitled")).toBeFocused();

  const chip = calendarRegion(app).getByRole("button", { name: "Untitled" });
  await chip.click({ button: "right" });
  await expect(app.getByRole("menu")).toBeVisible();
  await app.keyboard.press("Escape");

  await expect(app.getByRole("menu")).toHaveCount(0);
  await app.waitForTimeout(100);
  await expect(chip).toBeVisible();
});

appTest("Enter on empty title saves page as Untitled", async ({ app }) => {
  await openCalendarMode(app);
  await lastAllDayColumn(app).click();

  const titleInput = app.getByPlaceholder("Untitled");
  await expect(titleInput).toBeFocused();
  await app.keyboard.press("Enter");

  await expect(titleInput).not.toBeVisible();
  // A bar remains; wait past the deferred delete check to confirm it isn't removed.
  await app.waitForTimeout(100);
  await expect(calendarRegion(app).getByRole("button", { name: "Untitled" })).toBeVisible();
});

appTest("Escape on empty title deletes the page", { tag: ["@CAL-04:4"] }, async ({ app }) => {
  await openCalendarMode(app);
  await lastAllDayColumn(app).click();

  const titleInput = app.getByPlaceholder("Untitled");
  await expect(titleInput).toBeFocused();
  await app.keyboard.press("Escape");

  await expect(titleInput).not.toBeVisible();
  // Deferred delete (setTimeout 0): give it time to run.
  await app.waitForTimeout(100);
  await expect(calendarRegion(app).getByRole("button", { name: "Untitled" })).toHaveCount(0);
});

appTest("Escape with typed title keeps the page", async ({ app }) => {
  await openCalendarMode(app);
  await lastAllDayColumn(app).click();

  const titleInput = app.getByPlaceholder("Untitled");
  await titleInput.fill("Keep me");
  await app.keyboard.press("Escape");

  await expect(titleInput).not.toBeVisible();
  await app.waitForTimeout(100);
  await expect(calendarRegion(app).getByText("Keep me")).toBeVisible();
});

appTest(
  "outside click on empty popover deletes the page",
  { tag: ["@CAL-04:4"] },
  async ({ app }) => {
    await openCalendarMode(app);
    await lastAllDayColumn(app).click();
    await expect(app.getByPlaceholder("Untitled")).toBeFocused();

    await calendarRegion(app).click({ position: { x: 5, y: 5 } });

    await expect(app.getByPlaceholder("Untitled")).not.toBeVisible();
    await app.waitForTimeout(100);
    await expect(calendarRegion(app).getByRole("button", { name: "Untitled" })).toHaveCount(0);
  }
);

appTest(
  "outside click with typed title keeps the page",
  { tag: ["@CAL-04:4"] },
  async ({ app }) => {
    await openCalendarMode(app);
    await lastAllDayColumn(app).click();

    const titleInput = app.getByPlaceholder("Untitled");
    await titleInput.fill("Save on blur");
    await calendarRegion(app).click({ position: { x: 5, y: 5 } });

    await expect(titleInput).not.toBeVisible();
    await app.waitForTimeout(100);
    await expect(calendarRegion(app).getByText("Save on blur")).toBeVisible();
  }
);

async function centerOf(locator: ReturnType<Page["locator"]>) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Expected a visible element with a bounding box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

appTest("drag across all-day columns creates a multi-day span", async ({ app }) => {
  await openCalendarMode(app);

  // Last two columns, so the span starts today-or-later (past-only spans exercise different denorm paths).
  const cols = app.locator('[aria-label^="All-day events,"]');
  const colCount = await cols.count();
  const startCol = cols.nth(colCount - 2);
  const endCol = cols.nth(colCount - 1);

  const startAt = await centerOf(startCol);
  const endAt = await centerOf(endCol);

  await app.mouse.move(startAt.x, startAt.y);
  await app.mouse.down();
  const midX = (startAt.x + endAt.x) / 2;
  await app.mouse.move(midX, endAt.y, { steps: 5 });
  await app.mouse.move(endAt.x, endAt.y, { steps: 5 });
  await app.mouse.up();

  // Type a title so the page persists past handleAutoOpenConsumed's empty-title check.
  const titleInput = app.getByPlaceholder("Untitled");
  await expect(titleInput).toBeFocused();
  await titleInput.fill("Offsite");
  await app.keyboard.press("Enter");

  // Scoped to the calendar region: the sidebar page list also shows an "Offsite" entry.
  const calendarChips = app
    .getByRole("region", { name: "Week calendar" })
    .getByRole("button", { name: "Offsite" });
  await expect(calendarChips).toHaveCount(1);
});

appTest("drag right edge of multi-day chip extends the span", async ({ app }) => {
  await openCalendarMode(app);
  const calendar = app.getByRole("region", { name: "Week calendar" });

  const cols = app.locator('[aria-label^="All-day events,"]');
  const colCount = await cols.count();
  if (colCount < 3) return; // narrow layout — skip
  const startCol = cols.nth(colCount - 3);
  const midCol = cols.nth(colCount - 2);
  const endCol = cols.nth(colCount - 1);

  const startAt = await centerOf(startCol);
  const midAt = await centerOf(midCol);

  await app.mouse.move(startAt.x, startAt.y);
  await app.mouse.down();
  await app.mouse.move(midAt.x, midAt.y, { steps: 8 });
  await app.mouse.up();
  const titleInput = app.getByPlaceholder("Untitled");
  await titleInput.fill("Conference");
  await app.keyboard.press("Enter");

  const chips = calendar.getByRole("button", { name: "Conference" });
  await expect(chips).toHaveCount(1);

  const chipBox = await chips.first().boundingBox();
  if (!chipBox) throw new Error("chip missing");
  const endAt = await centerOf(endCol);

  const edgeX = chipBox.x + chipBox.width - 2;
  const edgeY = chipBox.y + chipBox.height / 2;
  await app.mouse.move(edgeX, edgeY);
  await app.mouse.down();
  await app.mouse.move(endAt.x, endAt.y, { steps: 10 });
  await app.mouse.up();

  await expect(chips).toHaveCount(1);
  const extendedBox = await chips.first().boundingBox();
  if (!extendedBox) throw new Error("chip missing after resize");
  expect(extendedBox.width).toBeGreaterThan(chipBox.width);
});

appTest("all-day chip renders at its declared bar height", async ({ app }) => {
  await openCalendarMode(app);
  const at = await centerOf(lastAllDayColumn(app));
  await app.mouse.move(at.x, at.y);
  await app.mouse.down();
  await app.mouse.up();
  await app.getByPlaceholder("Untitled").fill("Height check");
  await app.keyboard.press("Enter");

  const chip = calendarRegion(app).getByRole("button", { name: "Height check" }).first();
  await expect(chip).toBeVisible();
  const box = await chip.boundingBox();
  if (!box) throw new Error("chip missing");
  // 19 is ALL_DAY_BAR_HEIGHT, which the row pitch derives from. Asserted in a real browser: a Tailwind
  // class declared where it isn't scanned generates no rule, so the chip collapses to its text height.
  expect(box.height).toBe(19);
});

appTest("drag bottom edge of a timed block resizes without moving it", async ({ app }) => {
  await quickAdd(app, "Standup today 10am");
  await openCalendarMode(app);

  const block = app.locator("[data-cal-page-id]").filter({ hasText: "Standup" }).first();
  await expect(block).toBeVisible();
  // The grid opens scrolled to an hour before now, so a fixed 10am block sits above the viewport for most
  // of the day and the press lands at a negative y; toBeVisible() doesn't catch that.
  await centreInView(block);
  const before = await block.boundingBox();
  if (!before) throw new Error("block missing");

  await app.mouse.move(before.x + before.width / 2, before.y + before.height - 2);
  await app.mouse.down();
  await app.mouse.move(before.x + before.width / 2, before.y + before.height + 60, { steps: 10 });
  await app.mouse.up();

  const after = await block.boundingBox();
  if (!after) throw new Error("block missing after resize");
  // Grew downward and kept its start: a handle press that also armed the
  // block's move drag would slide the top edge instead.
  expect(after.height).toBeGreaterThan(before.height);
  expect(Math.abs(after.y - before.y)).toBeLessThan(4);
});

appTest(
  "click Ends preset inside date picker extends single-day to multi-day",
  { tag: ["@SCHED-04"] },
  async ({ app }) => {
    await openCalendarMode(app);
    const calendar = app.getByRole("region", { name: "Week calendar" });

    const cols = app.locator('[aria-label^="All-day events,"]');
    const colCount = await cols.count();
    // Asserted, not skipped: a skip would pass having proved nothing.
    expect(colCount).toBeGreaterThanOrEqual(3);
    const startCol = cols.nth(colCount - 3);
    await startCol.click();

    const titleInput = app.getByPlaceholder("Untitled");
    await expect(titleInput).toBeFocused();
    await titleInput.fill("Workshop");
    await app.keyboard.press("Enter");

    const chips = calendar.getByRole("button", { name: "Workshop" });
    await expect(chips).toHaveCount(1);
    const initialBox = await chips.first().boundingBox();
    if (!initialBox) throw new Error("chip missing");

    await chips.first().click();

    const dateTrigger = app.getByRole("button", { name: /^Scheduled: / });
    await dateTrigger.click();

    const ends3d = app.getByRole("button", { name: "Lasts 3d" });
    await expect(ends3d).toBeVisible();
    await ends3d.click();

    await expect(chips).toHaveCount(1);
    const extendedBox = await chips.first().boundingBox();
    if (!extendedBox) throw new Error("chip missing after extend");
    expect(extendedBox.width).toBeGreaterThan(initialBox.width * 2);
  }
);

appTest("dragging a multi-day chip preserves its duration", async ({ app }) => {
  await openCalendarMode(app);
  const calendar = app.getByRole("region", { name: "Week calendar" });

  const cols = app.locator('[aria-label^="All-day events,"]');
  const colCount = await cols.count();
  if (colCount < 4) return;
  const seedStartCol = cols.nth(colCount - 2);
  const seedEndCol = cols.nth(colCount - 1);
  const seedStartAt = await centerOf(seedStartCol);
  const seedEndAt = await centerOf(seedEndCol);

  await app.mouse.move(seedStartAt.x, seedStartAt.y);
  await app.mouse.down();
  await app.mouse.move(seedEndAt.x, seedEndAt.y, { steps: 8 });
  await app.mouse.up();
  const titleInput = app.getByPlaceholder("Untitled");
  await titleInput.fill("Trip");
  await app.keyboard.press("Enter");

  const chips = calendar.getByRole("button", { name: "Trip" });
  await expect(chips).toHaveCount(1);
  const initialBox = await chips.first().boundingBox();
  if (!initialBox) throw new Error("chip missing");

  // The drop must preserve the 2-day span, not collapse it to a single day.
  const dropCol = cols.nth(colCount - 4);
  const fromAt = await centerOf(chips.first());
  const toAt = await centerOf(dropCol);

  await app.mouse.move(fromAt.x, fromAt.y);
  await app.mouse.down();
  // Keep Y inside the all-day zone so the drop is the all-day reschedule, not timed.
  await app.mouse.move(fromAt.x - 20, fromAt.y, { steps: 4 });
  await app.mouse.move(toAt.x, toAt.y, { steps: 8 });
  await app.mouse.up();

  // Width preserved; a bare `onReschedule(start, undefined)` would shrink the bar.
  await expect(chips).toHaveCount(1);
  const movedBox = await chips.first().boundingBox();
  if (!movedBox) throw new Error("chip missing after drag");
  expect(Math.abs(movedBox.width - initialBox.width)).toBeLessThan(2);
});

appTest("multi-week event continues into the next week with checkbox + title", async ({ app }) => {
  await openCalendarMode(app);
  const calendar = app.getByRole("region", { name: "Week calendar" });

  const lastCol = lastAllDayColumn(app);
  await lastCol.click();
  const titleInput = app.getByPlaceholder("Untitled");
  await expect(titleInput).toBeFocused();
  await titleInput.fill("Conference");
  await app.keyboard.press("Enter");

  const chips = calendar.getByRole("button", { name: "Conference" });
  await expect(chips).toHaveCount(1);

  await chips.first().click();
  await app.getByRole("button", { name: /^Scheduled: / }).click();
  await app.getByRole("button", { name: "Lasts 3d" }).click();
  // Dismiss the date picker and popover so they don't trap focus during navigation.
  await app.keyboard.press("Escape");
  await app.keyboard.press("Escape");

  // Scope to the aria-label icon button: two buttons share the name "Next week".
  await app.locator('button[aria-label="Next week"]').click();

  // The visual-start chip re-renders the title although the event started before the view (TickTick-style boundary).
  const continuationChips = calendar.getByRole("button", { name: "Conference" });
  await expect(continuationChips.first()).toBeVisible();
  await expect(continuationChips.first()).toContainText("Conference");
});

appTest("collapsed top/bottom bands render labelled chevrons by default", async ({ app }) => {
  await openCalendarMode(app);

  await expect(app.getByRole("button", { name: "Expand 12am to 6am" })).toBeVisible();
  await expect(app.getByRole("button", { name: "Expand 10pm to 12am" })).toBeVisible();
});

appTest("clicking a band expands it; clicking the chevron collapses again", async ({ app }) => {
  await openCalendarMode(app);

  const topBand = app.getByRole("button", { name: "Expand 12am to 6am" });
  await topBand.click();
  await expect(topBand).not.toBeVisible();
  await expect(app.getByRole("button", { name: "Collapse 12am to 6am" })).toBeVisible();
  await expect(app.getByRole("separator", { name: "Adjust top collapse boundary" })).toBeVisible();

  await app.getByRole("button", { name: "Collapse 12am to 6am" }).click();
  await expect(app.getByRole("button", { name: "Expand 12am to 6am" })).toBeVisible();
});

appTest("collapse state persists across reload", async ({ app }) => {
  await openCalendarMode(app);

  await app.getByRole("button", { name: "Expand 10pm to 12am" }).click();
  await expect(app.getByRole("button", { name: "Collapse 10pm to 12am" })).toBeVisible();

  await app.reload();
  // Re-wait for workspace mount after reload: interactions while the shell boots can be dropped.
  await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
  await openCalendarMode(app);

  await expect(app.getByRole("button", { name: "Collapse 10pm to 12am" })).toBeVisible();
  await expect(app.getByRole("button", { name: "Expand 10pm to 12am" })).not.toBeVisible();
});

appTest("clicking a day-column's band overlay also expands the band", async ({ app }) => {
  await openCalendarMode(app);

  // Each day column renders its own band-overlay button, all sharing an aria-label, so target the first.
  const columnBand = app.getByRole("button", { name: "Expand collapsed early-morning hours" });
  await expect(columnBand.first()).toBeVisible();
  await columnBand.first().click();

  // Expansion is global: every column's overlay button is gone and the gutter exposes the collapse target.
  await expect(app.getByRole("button", { name: "Expand 12am to 6am" })).not.toBeVisible();
  await expect(columnBand).toHaveCount(0);
  await expect(app.getByRole("button", { name: "Collapse 12am to 6am" })).toBeVisible();
});

appTest("dragging the top-boundary handle moves the band's hour", async ({ app }) => {
  await openCalendarMode(app);

  await app.getByRole("button", { name: "Expand 12am to 6am" }).click();
  const handle = app.getByRole("separator", { name: "Adjust top collapse boundary" });
  await expect(handle).toBeVisible();

  const handleBox = await handle.boundingBox();
  if (!handleBox) throw new Error("boundary handle missing");

  // Drag far enough that a fit-to-viewport hour height still rounds to at least one whole hour.
  const startX = handleBox.x + handleBox.width / 2;
  const startY = handleBox.y + handleBox.height / 2;
  await app.mouse.move(startX, startY);
  await app.mouse.down();
  await app.mouse.move(startX, startY + 240, { steps: 8 });
  await app.mouse.up();

  // Anything strictly past 6 AM passes; pixel ratio depends on density.
  await expect(app.getByRole("button", { name: "Collapse 12am to 6am" })).not.toBeVisible();
  await expect(app.getByRole("button", { name: /^Collapse 12am to (?!6am)\d/ })).toBeVisible();
});

// Timed-grid mousedown wiring and scheduleOnce(start, end) need their own coverage: regressions fall
// through to the all-day branch or shrink the chip.

appTest("create timed event via grid click then drag to a different day", async ({ app }) => {
  await openCalendarMode(app);
  const calendar = calendarRegion(app);

  await app.getByRole("button", { name: "Expand 12am to 6am" }).click();
  await app.locator('[aria-label="Time grid"]').evaluate((el) => {
    el.scrollTop = 0;
  });

  // One column to the right is needed as the drag target.
  const cols = app.locator('[aria-label^="All-day events,"]');
  const colCount = await cols.count();
  if (colCount < 2) return; // narrow layout — skip
  const sourceAllDay = cols.nth(colCount - 2);
  const targetAllDay = cols.nth(colCount - 1);

  const sourceBox = await sourceAllDay.boundingBox();
  const targetBox = await targetAllDay.boundingBox();
  if (!sourceBox || !targetBox) throw new Error("column box missing");

  const sourceClickX = sourceBox.x + sourceBox.width / 2;
  const sourceClickY = sourceBox.y + sourceBox.height + 24; // just below the all-day row, inside the timed grid
  await app.mouse.click(sourceClickX, sourceClickY);

  const titleInput = app.getByPlaceholder("Untitled");
  await expect(titleInput).toBeFocused();
  await titleInput.fill("standup");
  await app.keyboard.press("Enter");

  const chips = calendar.getByRole("button", { name: "standup" });
  await expect(chips).toHaveCount(1);
  const chipBeforeBox = await chips.first().boundingBox();
  if (!chipBeforeBox) throw new Error("chip missing after create");

  // Cross the dnd-kit activation distance before moving onto the target.
  const fromX = chipBeforeBox.x + chipBeforeBox.width / 2;
  const fromY = chipBeforeBox.y + chipBeforeBox.height / 2;
  const toX = targetBox.x + targetBox.width / 2;

  await app.mouse.move(fromX, fromY);
  await app.mouse.down();
  await app.mouse.move(fromX + 16, fromY, { steps: 4 });
  await app.mouse.move(toX, fromY, { steps: 10 });
  await app.mouse.up();

  await expect(chips).toHaveCount(1);
  const chipAfterBox = await chips.first().boundingBox();
  if (!chipAfterBox) throw new Error("chip missing after drag");
  expect(chipAfterBox.x).toBeGreaterThan(chipBeforeBox.x);
});

appTest("events in a collapsed band render as a clickable +N more pill", async ({ app }) => {
  await openCalendarMode(app);
  const calendar = calendarRegion(app);

  await app.getByRole("button", { name: "Expand 12am to 6am" }).click();

  // Scroll to the top so a click near it lands at midnight, not at the smart-start position.
  await app.locator('[aria-label="Time grid"]').evaluate((el) => {
    el.scrollTop = 0;
  });

  const cols = app.locator('[aria-label^="All-day events,"]');
  const colCount = await cols.count();
  const targetAllDay = cols.nth(colCount - 1);
  const allDayBox = await targetAllDay.boundingBox();
  if (!allDayBox) throw new Error("all-day column missing");
  const timedX = allDayBox.x + allDayBox.width / 2;
  const timedY = allDayBox.y + allDayBox.height + 12;
  await app.mouse.click(timedX, timedY);

  const titleInput = app.getByPlaceholder("Untitled");
  await expect(titleInput).toBeFocused();
  await titleInput.fill("Early bird");
  await app.keyboard.press("Enter");
  await expect(calendar.getByText("Early bird").first()).toBeVisible();

  // The event now sits inside the collapsed band, so it becomes a +N more pill.
  await app.getByRole("button", { name: "Collapse 12am to 6am" }).click();
  const pill = calendar.getByRole("button", { name: /\d+ more pages?/ });
  await expect(pill.first()).toBeVisible();

  await pill.first().click();
  await expect(app.getByRole("button", { name: /Early bird/ }).first()).toBeVisible();
});

/** A block by the title it leads its accessible name with. */
function blockNamed(app: Page, title: string) {
  return calendarRegion(app).getByRole("button", { name: new RegExp(`^${title}, `) });
}

async function boxOf(target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error("no box: the target isn't drawn");
  return box;
}

appTest(
  "a chain of overlapping pages shows every page in a week column",
  { tag: ["@CAL-37"] },
  async ({ app }) => {
    await app.setViewportSize({ height: 900, width: 1440 });
    await quickAdd(app, "Planning today 5pm to 7pm");
    await quickAdd(app, "Design today 5:45pm to 7:15pm");
    await quickAdd(app, "Recap today 6:30pm to 7pm");
    await quickAdd(app, "Dinner today 7:30pm to 9pm");
    await openCalendarMode(app);

    for (const title of ["Planning", "Design", "Recap", "Dinner"]) {
      await expect(blockNamed(app, title)).toBeVisible();
    }
    await expect(
      calendarRegion(app).getByRole("button", { name: /^\d+ more pages?: / })
    ).toHaveCount(0);
    // Each indents one step past what's running when it starts; Dinner starts a clear column.
    const [planning, design, recap, dinner] = await Promise.all(
      ["Planning", "Design", "Recap", "Dinner"].map((title) => boxOf(blockNamed(app, title)))
    );
    expect(design!.x).toBeGreaterThan(planning!.x);
    expect(recap!.x).toBeGreaterThan(design!.x);
    expect(dinner!.x).toBe(planning!.x);
  }
);

appTest(
  "same-time pages split longest first, and a pill clear of their titles says when the rest are",
  { tag: ["@CAL-38"] },
  async ({ app }) => {
    await app.setViewportSize({ height: 900, width: 1440 });
    await quickAdd(app, "Call dentist today 1pm to 1:15pm");
    await quickAdd(app, "Deep work today 1pm to 4pm");
    await quickAdd(app, "Review today 1pm to 2pm");
    await quickAdd(app, "Standup today 1pm to 1:30pm");
    await openCalendarMode(app);

    const deepWork = await boxOf(blockNamed(app, "Deep work"));
    const review = await boxOf(blockNamed(app, "Review"));
    expect(deepWork.x).toBeLessThan(review.x);
    expect(deepWork.y).toBe(review.y);

    const pill = calendarRegion(app).getByRole("button", {
      name: "2 more pages at 1pm: Standup, Call dentist",
    });
    await expect(pill).toHaveText("+2 at 1pm");
    // In the free space under Review, off both titles.
    expect((await boxOf(pill)).y).toBeGreaterThanOrEqual(review.y + review.height - 1);

    // With different starts the earlier page takes the left, though the later one is longer.
    await quickAdd(app, "Plan today 6pm to 7pm");
    await quickAdd(app, "Write up today 6:30pm to 9pm");
    const plan = await boxOf(blockNamed(app, "Plan"));
    const writeUp = await boxOf(blockNamed(app, "Write up"));
    expect(plan.x).toBeLessThan(writeUp.x);
  }
);

/** Four pages at 1pm, of which a 1440 week column shows the two longest, and opens the pill's
 *  list of the other two. */
async function openOverflowList(app: Page) {
  await app.setViewportSize({ height: 900, width: 1440 });
  await quickAdd(app, "Call dentist today 1pm to 1:15pm");
  await quickAdd(app, "Deep work today 1pm to 4pm");
  await quickAdd(app, "Review today 1pm to 2pm");
  await quickAdd(app, "Standup today 1pm to 1:30pm");
  await openCalendarMode(app);
  const pill = calendarRegion(app).getByRole("button", { name: /^2 more pages at 1pm: / });
  await centreInView(pill);
  await pill.click();
  const list = app.getByRole("group", { name: "2 more at 1pm" });
  await expect(list).toBeVisible();

  return {
    list,
    row: (title: string) => list.getByRole("button", { name: new RegExp(`^${title}, `) }),
  };
}

/** A row's checkbox sits first, inside the row's left padding. */
async function tickRow(row: Locator) {
  const box = await boxOf(row);
  await row.click({ position: { x: 15, y: box.height / 2 } });
}

appTest(
  "a page ticked in the overflow list completes with Undo, and the list stays open with it faded",
  { tag: ["@CAL-39"] },
  async ({ app }) => {
    const { list, row } = await openOverflowList(app);
    // Time order, the longer first.
    await expect(list.getByRole("button")).toHaveText([/^Standup/, /^Call dentist/]);

    await tickRow(row("Standup"));
    await expect(row("Standup")).toHaveAccessibleName(/, done$/);
    await expect(list).toBeVisible();
    await expect(list.getByRole("button").first()).toHaveAccessibleName(/^Standup, /);
    await expect(row("Standup").locator("span").first()).toHaveClass(/opacity-50/);

    await app
      .getByRole("alert", { name: /^Completed/ })
      .getByRole("button", { name: "Undo" })
      .click();
    await expect(row("Standup")).not.toHaveAccessibleName(/, done$/);
  }
);

appTest(
  "the overflow list's arrows move, Space ticks and Return opens the page",
  { tag: ["@CAL-40:3"] },
  async ({ app }) => {
    const { row } = await openOverflowList(app);

    await row("Standup").focus();
    await app.keyboard.press("ArrowDown");
    await expect(row("Call dentist")).toBeFocused();
    await app.keyboard.press("Space");
    await expect(row("Call dentist")).toHaveAccessibleName(/, done$/);
    await app.keyboard.press("ArrowUp");
    await expect(row("Standup")).toBeFocused();

    await app.keyboard.press("Enter");
    await expect(app.locator(".ProseMirror")).toBeVisible();
    await expect(app.getByLabel("Page title")).toHaveText("Standup");
  }
);

appTest(
  "an overflow row opens its block's popover on a click and its block menu on a right-click",
  { tag: ["@CAL-40:3"] },
  async ({ app }) => {
    const { row } = await openOverflowList(app);

    await row("Call dentist").click();
    await expect(app.getByPlaceholder("Untitled")).toHaveValue("Call dentist");
    await app.keyboard.press("Escape");

    await row("Standup").click({ button: "right" });
    await expect(app.getByRole("menu")).toBeVisible();
    await app.getByRole("menuitem", { exact: true, name: "Delete" }).click();
    await expect(app.getByRole("alert", { name: /Standup/ })).toBeVisible();
    await expect(blockNamed(app, "Standup")).toHaveCount(0);
  }
);

appTest(
  "Cmd+Delete on an overflow row deletes its page, with Undo",
  { tag: ["@CAL-40:3"] },
  async ({ app }) => {
    const { row } = await openOverflowList(app);

    await row("Call dentist").focus();
    await app.keyboard.press(mod("Mod+Backspace"));
    const notice = app.getByRole("alert", { name: /Call dentist/ });
    await expect(notice).toBeVisible();
    const pill = (name: string) => calendarRegion(app).getByRole("button", { name });
    await expect(pill("1 more page at 1pm: Standup")).toBeVisible();

    await notice.getByRole("button", { name: "Undo" }).click();
    await expect(pill("2 more pages at 1pm: Standup, Call dentist")).toBeVisible();
  }
);

appTest("Jump to current week button returns to today's week", async ({ app }) => {
  await openCalendarMode(app);
  const heading = app.getByRole("heading", { name: "Visible week" });
  const initialLabel = await heading.textContent();

  const todayBtn = app.getByRole("button", { name: "Go to today" });
  await expect(todayBtn).toBeDisabled();

  const nextWeek = app.locator('button[aria-label="Next week"]');
  await nextWeek.click();
  await nextWeek.click();
  const movedLabel = await heading.textContent();
  expect(movedLabel).not.toBe(initialLabel);
  await expect(todayBtn).toBeEnabled();

  await todayBtn.click();
  await expect(heading).toHaveText(initialLabel ?? "");
  await expect(todayBtn).toBeDisabled();
});

/** Restoring a page must not look like making one. Deleting from inside the auto-open popover
 *  unmounts the block before it clears its claim on the page id, so a restore would match again and
 *  reopen the naming popover. */
appTest("a page restored from the trash opens no popover", async ({ app }) => {
  await openCalendarMode(app);
  await lastAllDayColumn(app).click();

  const titleInput = app.getByPlaceholder("Untitled");
  await titleInput.fill("Restored not created");
  await app.keyboard.press("Enter");
  await expect(titleInput).not.toBeVisible();

  // Delete from the block's own popover, which is the path that strands the claim.
  await calendarRegion(app).getByText("Restored not created").click();
  await app.getByRole("button", { name: "Delete" }).click();
  await expect(calendarRegion(app).getByText("Restored not created")).not.toBeVisible();

  // Let the undo toast lapse before restoring. While it is up the page is held in
  // the hidden set, so a restore would be invisible for reasons of its own.
  const toast = app.getByRole("alert", { name: /Restored not created/ });
  await expect(toast).toBeVisible();
  await expect(toast).not.toBeVisible({ timeout: 15_000 });

  await app.getByRole("button", { exact: true, name: "Trash" }).click();
  await app.getByRole("button", { name: "Restore Restored not created" }).click();

  await openCalendarMode(app);
  await expect(calendarRegion(app).getByText("Restored not created")).toBeVisible();
  await expect(app.getByPlaceholder("Untitled")).not.toBeVisible();
});

appTest("a block's open popover goes when a double-click opens its page", async ({ app }) => {
  await quickAdd(app, "Review today 3pm");
  await openCalendarMode(app);
  const block = calendarRegion(app).getByRole("button", { name: /^Review/ });
  await block.click();
  await expect(app.getByRole("dialog")).toBeVisible();

  await block.dblclick();

  await expect(app.locator(".ProseMirror")).toBeVisible();
  await expect(app.getByRole("dialog")).toHaveCount(0);
});

appTest("a slow double-click on a timed block opens its page", async ({ app }) => {
  await quickAdd(app, "Review today 3pm");
  await openCalendarMode(app);

  await slowDoubleClick(app, calendarRegion(app).getByRole("button", { name: /^Review/ }));

  await expect(app.locator(".ProseMirror")).toBeVisible();
  await expect(app.getByRole("dialog")).toHaveCount(0);
});

appTest("a slow double-click on an all-day bar opens its page", async ({ app }) => {
  await quickAdd(app, "Offsite today");
  await openCalendarMode(app);

  await slowDoubleClick(app, calendarRegion(app).getByRole("button", { name: /^Offsite/ }));

  await expect(app.locator(".ProseMirror")).toBeVisible();
  await expect(app.getByRole("dialog")).toHaveCount(0);
});

appTest(
  "delete in a block's popover opened from another's deletes the open one",
  async ({ app }) => {
    await quickAdd(app, "Review today 2pm");
    await quickAdd(app, "Retro today 4pm");
    await openCalendarMode(app);
    const calendar = calendarRegion(app);

    await calendar.getByRole("button", { name: /^Review/ }).click();
    await expect(app.getByRole("dialog")).toBeVisible();
    await calendar.getByRole("button", { name: /^Retro/ }).click();
    // The open popover, not any: Review's stays mounted, marked closed, through its close
    // animation, and on a slow runner Retro's mounts beside it, so a bare dialog locator matched
    // two and failed strict mode. Deleting while Review's is still closing is the case under test.
    const openPopover = app.locator('[role="dialog"][data-state="open"]');
    await expect(openPopover.getByPlaceholder("Untitled")).toHaveValue("Retro");
    await app.keyboard.press(mod("Mod+Shift+Backspace"));

    await expect(calendar.getByRole("button", { name: /^Retro/ })).toHaveCount(0);
    await expect(calendar.getByRole("button", { name: /^Review/ })).toBeVisible();
  }
);

appTest("the current-time line moves as time passes @mock-only", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-06-08T10:00:00") });
  await page.clock.resume();
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Workspace" })).toBeVisible();
  await openCalendarMode(page);

  const line = page.getByRole("separator", { name: "Current time" });
  const before = (await line.boundingBox())!.y;
  await page.clock.runFor(60 * 60_000);
  await expect.poll(async () => (await line.boundingBox())!.y).toBeGreaterThan(before);
});

appTest(
  "right-clicking a block opens the page's menu, as a list row's does",
  { tag: ["@CAL-20"] },
  async ({ app }) => {
    await quickAdd(app, "Review today 2pm");
    await quickAdd(app, "Offsite today");
    await quickAdd(app, "Standup every day at 10am");
    await openCalendarMode(app);
    const calendar = calendarRegion(app);
    const menu = app.getByRole("menu");
    const item = (name: string) => menu.getByRole("menuitem", { exact: true, name });

    for (const title of ["Review", "Offsite"]) {
      await appTest.step(`a ${title === "Review" ? "timed" : "all-day"} block`, async () => {
        await calendar.getByRole("button", { name: title }).first().click({ button: "right" });
        await expect(item("Complete")).toBeVisible();
        await expect(item("Rename")).toBeVisible();
        await expect(app.getByRole("dialog")).toHaveCount(0);
        await app.keyboard.press("Escape");
        await expect(menu).toHaveCount(0);
      });
    }

    await appTest.step("Rename opens the block's popover on its title", async () => {
      await calendar.getByRole("button", { name: /^Review/ }).click({ button: "right" });
      await item("Rename").click();
      const title = app.getByRole("dialog").getByPlaceholder("Untitled");
      await expect(title).toBeFocused();
      await expect(title).toHaveValue("Review");
      await app.keyboard.press("Escape");
    });

    await appTest.step("Delete takes the page off the calendar", async () => {
      await calendar.getByRole("button", { name: "Offsite" }).first().click({ button: "right" });
      await item("Delete").click();
      await expect(calendar.getByRole("button", { name: "Offsite" })).toHaveCount(0);
    });

    await appTest.step(
      "a later date of a repeating page offers only the series' edits",
      async () => {
        await app.locator('button[aria-label="Next week"]').click();
        // The week's last day: added after 10am on a week's last day, the series starts on next
        // week's first, and that first block is the page itself, with its full menu.
        await calendar.getByRole("button", { name: "Standup" }).last().click({ button: "right" });
        await expect(item("Stop repeating")).toBeVisible();
        await expect(item("Complete")).toHaveCount(0);
        await expect(item("Rename")).toHaveCount(0);
        await expect(item("When…")).toHaveCount(0);
        await expect(item("Repeat")).toHaveCount(0);
      }
    );
  }
);

appTest("Escape in the editor unfocuses it first", { tag: ["@CAL-21:2"] }, async ({ app }) => {
  await quickAdd(app, "Review today 2pm");
  await quickAdd(app, "Loose notes");
  const calendar = calendarRegion(app);
  const editor = app.getByRole("textbox", { name: "Page content" });
  const row = (title: string) => app.locator("[data-page-list-item]").filter({ hasText: title });

  await appTest.step("from a page opened in the list, once a selection is cleared", async () => {
    await row("Loose notes").click();
    await editor.click();
    await app.keyboard.type("agenda");
    await app.keyboard.press(mod("Mod+a"));
    await app.keyboard.press("Escape");
    await expect(editor).toBeFocused();
    await app.keyboard.press("Escape");
    await expect(editor).not.toBeFocused();
    await expect(editor).toBeVisible();
    await app.keyboard.press("Escape");
    await expect(calendar).toBeVisible();
    await expect(editor).not.toBeVisible();
  });

  await appTest.step("from a page the calendar opened", async () => {
    await calendar.getByRole("button", { name: "Review" }).first().dblclick();
    await expect(editor).toBeVisible();
    await editor.click();
    await app.keyboard.press("Escape");
    await expect(editor).not.toBeFocused();
    await app.keyboard.press("Escape");
    await expect(calendar).toBeVisible();
  });

  await appTest.step("a multi-selection is cleared first, in the view it was made", async () => {
    // Leaving for the trash remounts the list, so its Escape registers after the editor's.
    await app.getByRole("button", { name: "Trash" }).click();
    await app.getByRole("button", { name: /^Inbox/ }).click();
    await row("Loose notes").click();
    await expect(editor).toBeVisible();
    await row("Loose notes").click({ modifiers: ["ControlOrMeta"] });
    await row("Review").click({ modifiers: ["ControlOrMeta"] });
    await expect(row("Review")).toHaveAttribute("data-selected", "true");
    await app.keyboard.press("Escape");
    await expect(row("Review")).not.toHaveAttribute("data-selected", "true");
    await expect(editor).toBeVisible();
    await app.keyboard.press("Escape");
    await expect(calendar).toBeVisible();
  });
});

/** What one painted frame showed of a block: whether the element marked before the tick is the one
 *  in its slot, where it sits, and how it draws. */
interface BlockFrame {
  box: string;
  element: "kept" | "replaced" | "gone";
  label: string;
  opacity: string;
}

/**
 * Marks the two blocks' elements, ticks the first, and records both on every animation frame
 * until `settleMs` after the press lands, which on a slow runner is well after the watch starts. An
 * assertion on where things end up passes over a block that vanished, moved or was replaced for a
 * frame or two; the frames show it.
 */
async function tickAndWatchFrames(
  app: Page,
  ticked: Locator,
  neighbour: Locator,
  title: string,
  settleMs = 1500
): Promise<{ ticked: BlockFrame[]; neighbour: BlockFrame[] }> {
  await ticked.evaluate(
    (el) => ((window as unknown as { __tickedBlock: Element }).__tickedBlock = el)
  );
  await neighbour.evaluate(
    (el) => ((window as unknown as { __neighbourBlock: Element }).__neighbourBlock = el)
  );
  await app.evaluate((ms) => {
    type Probe = { done: Promise<unknown>; start: () => void };
    const w = window as unknown as {
      __tickedBlock: HTMLElement;
      __neighbourBlock: HTMLElement;
      __framesProbe: Probe;
    };
    const column = w.__tickedBlock.closest('[role="group"]')!;
    // The slot is what's at the marked element's place in the column: the element itself, or
    // whatever took over its title there.
    const watch = (marked: HTMLElement) => {
      const name = (marked.getAttribute("aria-label") ?? "").split(",")[0]!;
      return () => {
        const inSlot =
          [...column.querySelectorAll<HTMLElement>("[data-cal-page-id]")].find(
            (el) => (el.getAttribute("aria-label") ?? "").split(",")[0] === name
          ) ?? null;
        const el = marked.isConnected ? marked : inSlot;
        const r = el?.getBoundingClientRect();
        return {
          box: r ? `${r.x},${r.y},${r.width},${r.height}` : "none",
          element: marked.isConnected ? "kept" : inSlot ? "replaced" : "gone",
          label: el?.getAttribute("aria-label") ?? "",
          opacity: el ? getComputedStyle(el).opacity : "",
        };
      };
    };
    const readTicked = watch(w.__tickedBlock);
    const readNeighbour = watch(w.__neighbourBlock);
    const frames = { neighbour: [] as unknown[], ticked: [] as unknown[] };
    let resolve: (v: unknown) => void = () => {};
    const done = new Promise((r) => (resolve = r));
    w.__framesProbe = {
      done,
      start: () => {
        let until = Infinity;
        w.__tickedBlock.addEventListener("pointerdown", () => (until = performance.now() + ms), {
          capture: true,
          once: true,
        });
        // The first entry is the block as it stood before the tick.
        frames.ticked.push(readTicked());
        frames.neighbour.push(readNeighbour());
        const frame = () => {
          frames.ticked.push(readTicked());
          frames.neighbour.push(readNeighbour());
          if (performance.now() < until) requestAnimationFrame(frame);
          else resolve(frames);
        };
        requestAnimationFrame(frame);
      },
    };
  }, settleMs);

  await ticked.hover();
  await app.evaluate(() =>
    (window as unknown as { __framesProbe: { start: () => void } }).__framesProbe.start()
  );
  await clickBlockCheckbox(ticked, title);
  return app.evaluate(
    () =>
      (window as unknown as { __framesProbe: { done: Promise<unknown> } }).__framesProbe
        .done as Promise<{ ticked: BlockFrame[]; neighbour: BlockFrame[] }>
  );
}

/** Each run of frames that looked the same, once: a steady block is one entry, a flash is three. */
function runs(frames: BlockFrame[], look: (f: BlockFrame) => string): string[] {
  return frames.map(look).filter((seen, i, all) => i === 0 || seen !== all[i - 1]);
}

for (const repeating of [true, false]) {
  appTest(
    `ticking a ${repeating ? "repeating" : "plain"} page beside another redraws it in place and moves nothing`,
    { tag: ["@CAL-36:2"] },
    async ({ app }) => {
      // Wide enough that a half column keeps its title rather than folding into "+1".
      await app.setViewportSize({ height: 900, width: 2000 });
      await quickAdd(app, "Standup today 10am");
      await quickAdd(app, "Review today 10am");
      await openCalendarMode(app);
      const calendar = calendarRegion(app);
      const standup = calendar
        .getByRole("button", { name: /^Standup, / })
        .filter({ hasNot: app.getByLabel("Repeat", { exact: true }) });
      const review = calendar.getByRole("button", { name: /^Review, / });
      await centreInView(review);

      if (repeating) {
        await standup.click();
        await app.getByRole("button", { name: "Set repeat" }).click();
        await app.getByRole("button", { name: /^Every day/ }).click();
        await expect(app.getByRole("button", { name: /Repeat: every day/i }).first()).toBeVisible();
        await expect(async () => {
          await app.keyboard.press("Escape");
          await expect(app.getByRole("dialog")).toHaveCount(0, { timeout: 500 });
        }).toPass();
      }
      // Side by side: each takes half the column.
      const before = { review: await review.boundingBox(), standup: await standup.boundingBox() };
      expect(before.standup?.y).toBe(before.review?.y);
      expect(before.standup?.width).toBeCloseTo(before.review?.width ?? 0, 0);
      await app.mouse.move(0, 0);

      const frames = await tickAndWatchFrames(app, standup.first(), review, "Standup");

      await appTest.step("the ticked block keeps its element and its box", () => {
        expect
          .soft(runs(frames.ticked, (f) => `${f.element} at ${f.box}`))
          .toEqual([`kept at ${frames.ticked[0]!.box}`]);
      });

      await appTest.step("it ends ticked and at half strength", () => {
        const last = frames.ticked[frames.ticked.length - 1]!;
        expect.soft(last.label).toMatch(/, done$/);
        expect.soft(last.opacity).toBe("0.5");
      });

      await appTest.step("the page beside it keeps its element, its box and its look", () => {
        const first = frames.neighbour[0]!;
        expect(runs(frames.neighbour, (f) => `${f.element} at ${f.box}, ${f.opacity}`)).toEqual([
          `kept at ${first.box}, ${first.opacity}`,
        ]);
      });
    }
  );
}

appTest(
  "after Escape unfocuses the editor, Space completes the open page and the arrows move",
  { tag: ["@CAL-21:2"] },
  async ({ app }) => {
    await createFolder(app, "Errands");
    await quickAdd(app, "Buy stamps");
    await quickAdd(app, "Post parcel");
    await quickAdd(app, "Fetch keys");
    const editor = app.getByRole("textbox", { name: "Page content" });
    const rows = app.locator("[data-page-list-item]");

    async function escapeFromTopPage() {
      await rows.first().click();
      await editor.click();
      await app.keyboard.press("Escape");
      await expect(editor).not.toBeFocused();
    }

    await appTest.step("Space completes the open page", async () => {
      await escapeFromTopPage();
      await app.keyboard.press("Space");
      await expect(rows).toHaveCount(2);
      await expect(editor).toBeVisible();
    });

    await appTest.step("the arrows move to the next page", async () => {
      await escapeFromTopPage();
      await app.keyboard.press("ArrowDown");
      await expect(rows.nth(1)).toHaveAttribute("data-active", "true");
    });
  }
);

/** Each day's left edge, in order, in every row the selectors name. */
function dayEdges(app: Page, selectors: string[]): Promise<number[][]> {
  return app.evaluate(
    (all) =>
      all.map((selector) =>
        [...document.querySelectorAll(selector)].map((el) => el.getBoundingClientRect().left)
      ),
    selectors
  );
}

/** Every row holds the first row's days, each within a pixel of the first row's. */
function expectColumnsLineUp(rows: number[][]) {
  const [first, ...rest] = rows;
  expect(first!.length).toBeGreaterThan(1);
  for (const row of rest) {
    expect(row).toHaveLength(first!.length);
    row.forEach((left, day) => expect(Math.abs(left - first![day]!)).toBeLessThanOrEqual(1));
  }
}

for (const theme of ["light", "dark"] as const) {
  appTest(
    `in ${theme}, each day's column lines up from the header down through the grid`,
    async ({ app }) => {
      await app.evaluate((name) => localStorage.setItem("pikos-theme", name), theme);
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
      await openCalendarMode(app);

      await appTest.step("week: the day header, the all-day strip and the time grid", async () => {
        const week = '[aria-label="Week calendar"]';
        expectColumnsLineUp(
          await dayEdges(app, [
            `${week} > div:first-child > [role="button"]`,
            `${week} [aria-label="All-day events"] [data-day-index]`,
            `${week} [aria-label="Time grid"] [role="group"]`,
          ])
        );
      });

      await appTest.step("month: the weekday header and the first week's cells", async () => {
        await app.keyboard.press("m");
        const month = app.getByRole("region", { name: "Month calendar" });
        await expect(month).toBeVisible();
        expectColumnsLineUp(
          await dayEdges(app, [
            '[aria-label="Month calendar"] > div:first-child > div',
            '[aria-label="Month calendar"] > div:nth-child(2) > div:first-child > [data-month-day]',
          ])
        );
      });
    }
  );
}

appTest(
  "the calendar opens on this morning's first block with the now line in view @mock-only",
  async ({ page }) => {
    await page.clock.install({ time: new Date("2026-09-15T11:20:00") });
    await page.clock.resume();
    await page.goto("/");
    await expect(page.getByRole("main", { name: "Workspace" })).toBeVisible();
    await quickAdd(page, "Order the frame today 7am");
    await quickAdd(page, "Taxes today 9am");

    await openCalendarMode(page);

    const calendar = calendarRegion(page);
    await expect(calendar.getByRole("button", { name: /^Order the frame/ })).toBeInViewport();
    await expect(page.getByRole("separator", { name: "Current time" })).toBeInViewport();
  }
);

appTest(
  "a timed block dragged over the grid carries no time tag, and over the all-day strip says the day",
  { tag: ["@CAL-42"] },
  async ({ app }) => {
    await quickAdd(app, "Call the bank today 1pm to 2pm");
    await openCalendarMode(app);
    const block = blockNamed(app, "Call the bank");
    await centreInView(block);

    const from = await centerOf(block);
    await app.mouse.move(from.x, from.y);
    await app.mouse.down();
    await app.mouse.move(from.x, from.y + 60, { steps: 8 });
    const tag = calendarRegion(app).locator("[data-drop-when]:visible");
    await expect(block).toHaveClass(/opacity-40/);
    // The ghost draws on the first move after it mounts; without it there'd be nothing to tag.
    await app.mouse.move(from.x, from.y + 90, { steps: 4 });
    await expect(
      calendarRegion(app).locator(".opacity-80:visible", { hasText: "Call the bank" })
    ).toHaveCount(1);
    await expect(tag).toHaveCount(0);

    const stripAt = await centerOf(lastAllDayColumn(app));
    await app.mouse.move(stripAt.x, stripAt.y, { steps: 8 });
    await expect(tag).toHaveText(/^\w{3}, all day$/);
    await app.mouse.up();
  }
);

appTest(
  "a block dragged over the grid carries no time tag, and over the all-day strip says all day @mock-only",
  async ({ page }) => {
    await page.clock.install({ time: new Date("2026-09-15T08:00:00") });
    await page.clock.resume();
    await page.goto("/");
    await expect(page.getByRole("main", { name: "Workspace" })).toBeVisible();
    await quickAdd(page, "Call the bank wed 10am");
    await openCalendarMode(page);
    const block = calendarRegion(page).getByRole("button", { name: /^Call the bank/ });
    await centreInView(block);

    const from = await centerOf(block);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 60, { steps: 8 });

    // The block and the grid say where it lands.
    const tag = calendarRegion(page).locator("[data-drop-when]:visible");
    await expect(block).toHaveClass(/opacity-40/);
    await expect(tag).toHaveCount(0);

    const strip = page.getByLabel("All-day events, Wednesday September 16");
    const stripAt = await centerOf(strip);
    await page.mouse.move(stripAt.x, stripAt.y, { steps: 8 });
    await expect(tag).toHaveText("Wed, all day");
    await page.mouse.up();
  }
);

appTest(
  "Quick Add outlines on the week where the page will land as the words read a time @mock-only",
  async ({ page }) => {
    await page.clock.install({ time: new Date("2026-09-15T11:20:00") });
    await page.clock.resume();
    await page.goto("/");
    await expect(page.getByRole("main", { name: "Workspace" })).toBeVisible();
    await openCalendarMode(page);

    await page.keyboard.press(mod("Mod+n"));
    const dialog = page.getByRole("dialog", { name: "Quick Add" });
    const input = page.getByRole("textbox", { name: "Quick Add input" });
    // The open dialog hides the week from the accessibility tree, so it's found by its markup.
    const landing = page.locator("[data-quick-add-landing]");
    await input.fill("Lunch with Sam thursday");
    await expect(landing).toHaveCount(0);

    await input.fill("Lunch with Sam thursday 1pm");
    await expect(landing).toBeVisible();
    const thursday = await centerOf(
      page.locator('[aria-label="All-day events, Thursday September 17"]')
    );
    const at = await centerOf(landing);
    expect(Math.abs(at.x - thursday.x)).toBeLessThan(10);
    const box = await landing.boundingBox();
    const onePm = await page
      .locator('[aria-label="Time grid"]')
      .getByText("1pm", { exact: true })
      .boundingBox();
    const onePmLine = (onePm?.y ?? 0) + (onePm?.height ?? 0) / 2;
    expect(Math.abs((box?.y ?? 0) - onePmLine)).toBeLessThan(3);

    await input.fill("Lunch with Sam friday 7am");
    const friday = await centerOf(
      page.locator('[aria-label="All-day events, Friday September 18"]')
    );
    await expect
      .poll(async () => Math.abs((await centerOf(landing)).x - friday.x))
      .toBeLessThan(10);
    const morning = await landing.boundingBox();
    const panel = await dialog.boundingBox();
    expect(morning?.y ?? 0).toBeGreaterThan((panel?.y ?? 0) + (panel?.height ?? 0));
    await expect(landing).toBeInViewport();

    await page.keyboard.press("Escape");
    await expect(landing).toHaveCount(0);
  }
);
