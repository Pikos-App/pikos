/**
 * The scheduling popovers drawn as Settings' grouped cards, measured in the drawn window: where
 * they open, the one type scale and button shape they share, and how each picker marks its
 * current value.
 */

import type { Locator, Page } from "@playwright/test";

import { test as base, centreInView, expect, openCalendarMode, quickAdd } from "./fixtures";

// The colours measured here are light mode's. Stored rather than emulated, since Linux hides
// System and always starts dark.
const appTest = base.extend({
  context: async ({ context }, use) => {
    await context.addInitScript(() => localStorage.setItem("pikos-theme", "light"));
    await use(context);
  },
});

type Box = { x: number; y: number; width: number; height: number };

async function boxOf(target: Locator): Promise<Box> {
  const box = await target.boundingBox();
  if (!box) throw new Error("expected a drawn box");
  return box;
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Where a popover lands, read once its opening zoom has finished. */
async function expectInsideWindow(app: Page, target: Locator) {
  await app.evaluate(() => {
    for (const animation of document.getAnimations()) animation.finish();
  });
  const box = await boxOf(target);
  const window = app.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(window.width);
  expect(box.y + box.height).toBeLessThanOrEqual(window.height);
}

function computed(target: Locator, property: string): Promise<string> {
  return target.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);
}

/** A size as laid out, which a menu's opening zoom doesn't scale. */
function layoutSize(target: Locator, size: "offsetHeight" | "offsetWidth"): Promise<number> {
  return target.evaluate((el, key) => (el as HTMLElement)[key], size);
}

function blockPopover(app: Page): Locator {
  return app
    .getByRole("dialog")
    .filter({ has: app.getByRole("button", { exact: true, name: "Open page" }) });
}

async function openBlock(app: Page, title: string): Promise<Locator> {
  const block = app
    .getByRole("region", { name: "Week calendar" })
    .getByRole("button", { name: new RegExp(`^${title}, `) });
  await centreInView(block);
  await block.click();
  const popover = blockPopover(app);
  await expect(popover).toBeVisible();
  return popover;
}

/** The visible week's last day as Quick Add reads it ("Dec 20, 2026"), so a block there sits in the
 *  rightmost column whatever day the test runs. The year is spelled out because Quick Add moves a
 *  date already past to next year, and on the week's last day 10am may be past. */
async function lastDayOfWeek(app: Page): Promise<string> {
  const label = await app
    .getByRole("region", { name: "Week calendar" })
    .getByLabel(/^All-day events,/)
    .last()
    .getAttribute("aria-label");
  const [month = "", day = ""] = (label ?? "").split(" ").slice(-2);
  const today = await app.evaluate(() => ({
    month: new Date().getMonth(),
    year: new Date().getFullYear(),
  }));
  const isNextYear = month === "January" && today.month === 11;
  const year = isNextYear ? today.year + 1 : today.year;

  return `${month.slice(0, 3)} ${day}, ${year}`;
}

/** The check sits at its item's trailing edge, after its text, and the text stays regular weight. */
async function expectTrailingCheck(item: Locator, text: string) {
  const check = item.locator("[data-menu-check] svg");
  const label = item.getByText(text, { exact: true });
  await expect(check).toHaveCount(1);
  const checkBox = await boxOf(check);
  const labelBox = await boxOf(label);
  const itemBox = await boxOf(item);
  expect(checkBox.x).toBeGreaterThan(labelBox.x + labelBox.width);
  expect(itemBox.x + itemBox.width - (checkBox.x + checkBox.width)).toBeLessThan(16);
  expect(await computed(check, "width")).toBe("16px");
  expect(await computed(label, "font-weight")).toBe("400");
}

appTest(
  "at 200% text the block popover and its date picker stay in the window",
  async ({ app }) => {
    await app.setViewportSize({ height: 1000, width: 1280 });
    await app.evaluate(() => localStorage.setItem("pikos:interfaceTextScale", "2"));
    await app.reload();
    await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
    await quickAdd(app, "Sprint planning today at 10am");
    await openCalendarMode(app);
    await app.keyboard.press("d");

    const popover = await openBlock(app, "Sprint planning");
    await expectInsideWindow(app, popover);

    await popover.getByRole("button", { name: /^Scheduled: / }).click();
    const picker = app.getByRole("dialog", { name: "Schedule picker" });
    await expect(picker).toBeVisible();
    await expectInsideWindow(app, picker);
  }
);

appTest(
  "a block popover that opens left of its block opens its date picker further left, not over it",
  async ({ app }) => {
    await app.setViewportSize({ height: 1000, width: 1280 });
    await openCalendarMode(app);
    await quickAdd(app, `Week end review ${await lastDayOfWeek(app)} at 10am`);

    const popover = await openBlock(app, "Week end review");
    await popover.getByRole("button", { name: /^Scheduled: / }).click();
    const picker = app.getByRole("dialog", { name: "Schedule picker" });
    await expect(picker).toBeVisible();
    await expectInsideWindow(app, picker);
    expect(overlaps(await boxOf(picker), await boxOf(popover))).toBe(false);
  }
);

appTest(
  "the scheduling flow sets values, items and times at 13, segments at 12, weekdays at 11",
  async ({ app }) => {
    await quickAdd(app, "Type scale today at 10am");
    await openCalendarMode(app);
    const popover = await openBlock(app, "Type scale");

    for (const name of [/^Scheduled: /, /^Reminder: /, /^Repeat: |^Set repeat$/]) {
      expect(await computed(popover.getByRole("button", { name }), "font-size")).toBe("13px");
    }
    expect(await computed(popover.getByText("Repeat", { exact: true }), "font-size")).toBe("13px");

    await popover.getByRole("button", { name: /^Scheduled: / }).click();
    const picker = app.getByRole("dialog", { name: "Schedule picker" });
    await expect(picker).toBeVisible();
    const time = picker.getByRole("option").first();
    expect(await computed(time, "font-size")).toBe("13px");
    expect(await computed(picker.getByRole("button", { name: "Tomorrow" }), "font-size")).toBe(
      "12px"
    );
    expect(await computed(picker.getByRole("button", { name: "Duration: 1h" }), "font-size")).toBe(
      "12px"
    );
    expect(await computed(picker.getByText("Mo", { exact: true }), "font-size")).toBe("11px");
    expect(await computed(picker.getByLabel("Type a date"), "font-size")).toBe("13px");
  }
);

appTest(
  "the date picker fills the chosen day and time, and quick picks share one segmented shape",
  async ({ app }) => {
    await quickAdd(app, "Filled day today at 10am");
    await openCalendarMode(app);
    const popover = await openBlock(app, "Filled day");
    await popover.getByRole("button", { name: /^Scheduled: / }).click();
    const picker = app.getByRole("dialog", { name: "Schedule picker" });
    await expect(picker).toBeVisible();

    const chosenDay = picker.locator('button[aria-pressed="true"]').filter({ hasText: /^\d+$/ });
    const fill = chosenDay.locator("span");
    expect(await computed(fill, "background-color")).toBe("rgb(17, 122, 96)");
    expect(await computed(fill, "color")).toBe("rgb(255, 255, 255)");

    const chosenTime = picker.getByRole("option", { selected: true });
    expect(await computed(chosenTime, "background-color")).toBe("rgb(17, 122, 96)");

    const quickPicks = picker.getByRole("group", { name: "Quick dates" });
    const durations = picker.getByRole("group", { name: "Duration" });
    const quickHeight = await layoutSize(quickPicks.getByRole("button").first(), "offsetHeight");
    expect(await layoutSize(durations.getByRole("button").first(), "offsetHeight")).toBe(
      quickHeight
    );
  }
);

appTest(
  "the repeat picker's Ends is the same segmented control as the date picker's",
  async ({ app }) => {
    await quickAdd(app, "Ends shape today at 10am");
    await openCalendarMode(app);
    const popover = await openBlock(app, "Ends shape");
    await popover.getByRole("button", { name: /^Set repeat$/ }).click();
    await app.getByRole("button", { exact: true, name: "Every day" }).click();

    const ends = app.getByRole("group", { name: "Ends" });
    await expect(ends).toBeVisible();
    const never = ends.getByRole("button", { name: "Never" });
    await expect(never).toHaveAttribute("aria-pressed", "true");
    expect(await layoutSize(never, "offsetHeight")).toBe(20);
    expect(await computed(never, "font-size")).toBe("12px");
    expect(await computed(never, "background-color")).toBe("rgb(255, 255, 255)");
  }
);

appTest(
  "the reminder menu holds each choice on one line with a trailing check, with no bells",
  async ({ app }) => {
    await quickAdd(app, "Reminder width today at 10am");
    await openCalendarMode(app);
    const popover = await openBlock(app, "Reminder width");
    await popover.getByRole("button", { name: /^Reminder: / }).click();

    const menu = app.getByRole("menu");
    await expect(menu).toBeVisible();
    expect(await layoutSize(menu, "offsetWidth")).toBeGreaterThanOrEqual(220);
    await expect(menu.locator("svg.lucide-bell")).toHaveCount(0);

    const items = menu.getByRole("menuitemcheckbox");
    for (const item of await items.all()) {
      expect(await layoutSize(item, "offsetHeight")).toBeLessThanOrEqual(26);
    }
    await expectTrailingCheck(
      menu.getByRole("menuitemcheckbox", { checked: true }).first(),
      "10 minutes before"
    );
  }
);

appTest("the priority and folder pickers mark the current value one way", async ({ app }) => {
  await quickAdd(app, "One check today at 10am");
  await openCalendarMode(app);
  const popover = await openBlock(app, "One check");

  await popover.getByRole("button", { name: "Priority: No priority" }).click();
  await expectTrailingCheck(app.getByRole("menuitemradio", { name: "No priority" }), "No priority");
  await app.keyboard.press("Escape");

  await popover.getByRole("button", { name: "Folder: Inbox" }).click();
  const folders = app.getByRole("dialog", { name: "Folder" });
  await expectTrailingCheck(folders.getByRole("button", { name: "Inbox" }), "Inbox");
});

appTest(
  "a date typed in the picker rings the day and time it reads, and says it, before Return @mock-only",
  async ({ page }) => {
    await page.clock.install({ time: new Date("2026-09-15T11:20:00") });
    await page.clock.resume();
    await page.goto("/");
    await expect(page.getByRole("main", { name: "Workspace" })).toBeVisible();
    await quickAdd(page, "Pay the rent tomorrow");
    await page.locator("[data-page-list-item]").filter({ hasText: "Pay the rent" }).click();
    await page.getByRole("button", { name: "Scheduled: Tomorrow" }).click();
    const picker = page.getByRole("dialog", { name: "Schedule picker" });
    await expect(picker).toBeVisible();

    await picker.getByRole("button", { exact: true, name: "Today" }).focus();
    await page.keyboard.type("fri 4pm");

    const field = picker.getByRole("textbox", { name: "Type a date" });
    await expect(field).toHaveValue("fri 4pm");
    await expect(field).toHaveAccessibleDescription("Fri, Sep 18 · 4:00pm");
    await expect(picker.locator("[data-ringed]")).toHaveAccessibleName("September 18, 2026");
    await expect(picker.getByRole("option", { name: "4:00pm" })).toHaveClass(/ring-action/);
    await expect(page.getByRole("button", { name: "Scheduled: Tomorrow" })).toBeVisible();

    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("button", { name: "Scheduled: Fri, Sep 18 · 4:00pm" })
    ).toBeVisible();
    await expect(picker.locator("[data-ringed]")).toHaveCount(0);
  }
);
