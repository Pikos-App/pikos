import type { Page } from "@playwright/test";

import { test as appTest, dayFrom, expect, quickAdd, typedDate } from "./fixtures";

async function setSort(app: Page, mode: "Date" | "Title" | "Priority" | "Manual") {
  await app.getByRole("button", { name: /^Sort (by|manually)/ }).click();
  await app.getByRole("menuitemradio", { name: mode }).click();
  const name = mode === "Manual" ? "Sort manually" : `Sort by ${mode.toLowerCase()}`;
  await expect(app.getByRole("button", { name })).toBeVisible();
}

/** The visible page-list-item titles in document order, trimmed: rows carry badges and dates after the title. */
async function visibleTitles(app: Page): Promise<string[]> {
  const items = app.locator("[data-page-list-item]");
  const count = await items.count();
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const text = (await items.nth(i).textContent()) ?? "";
    out.push(text.trim());
  }
  return out;
}

appTest("sort by Title orders the page list alphabetically", async ({ app }) => {
  // Seed out of alphabetical order so a no-op sort leaves insertion order; each title leads with a unique letter.
  await quickAdd(app, "charlie note");
  await quickAdd(app, "alpha note");
  await quickAdd(app, "bravo note");

  await expect(app.getByRole("button", { name: "Sort manually" })).toBeVisible();

  await setSort(app, "Title");

  const titles = await visibleTitles(app);
  const aIdx = titles.findIndex((t) => t.startsWith("alpha note"));
  const bIdx = titles.findIndex((t) => t.startsWith("bravo note"));
  const cIdx = titles.findIndex((t) => t.startsWith("charlie note"));
  expect(aIdx).toBeGreaterThanOrEqual(0);
  expect(bIdx).toBeGreaterThan(aIdx);
  expect(cIdx).toBeGreaterThan(bIdx);
});

appTest("sort by Date orders the page list by schedule", async ({ app }) => {
  await quickAdd(app, "alpha today");
  await quickAdd(app, `bravo ${await typedDate(app, 1)} at 9am`);
  await quickAdd(app, `charlie on ${await typedDate(app, 7)}`);

  // Each page must have a schedule chip, or the date-sort assertion races the no-schedule fallback.
  // An all-day page due today reads "Today"; the others read "MMM d".
  const { monthDay: tomorrow } = await dayFrom(app, 1);
  const { monthDay: nextWeek } = await dayFrom(app, 7);
  const list = app.locator("[data-page-list-item]");
  await expect(list.filter({ hasText: "alpha" })).toContainText("Today");
  await expect(list.filter({ hasText: "bravo" })).toContainText(tomorrow);
  await expect(list.filter({ hasText: "charlie" })).toContainText(nextWeek);

  await setSort(app, "Date");

  const titles = await visibleTitles(app);
  const todayIdx = titles.findIndex((t) => t.startsWith("alpha"));
  const tomorrowIdx = titles.findIndex((t) => t.startsWith("bravo"));
  const nextWeekIdx = titles.findIndex((t) => t.startsWith("charlie"));
  expect(todayIdx).toBeGreaterThanOrEqual(0);
  expect(tomorrowIdx).toBeGreaterThan(todayIdx);
  expect(nextWeekIdx).toBeGreaterThan(tomorrowIdx);
});

appTest("sort by Priority orders the page list Urgent first", async ({ app }) => {
  // !1=Urgent, !2=High, !low=Low. Titles don't start with priority labels, so assertions use the leading text.
  await quickAdd(app, "minor cleanup !low");
  await quickAdd(app, "build issue !1");
  await quickAdd(app, "design draft !2");

  await setSort(app, "Priority");

  const titles = await visibleTitles(app);
  const urgentIdx = titles.findIndex((t) => t.startsWith("build issue"));
  const highIdx = titles.findIndex((t) => t.startsWith("design draft"));
  const lowIdx = titles.findIndex((t) => t.startsWith("minor cleanup"));
  expect(urgentIdx).toBeGreaterThanOrEqual(0);
  expect(highIdx).toBeGreaterThan(urgentIdx);
  expect(lowIdx).toBeGreaterThan(highIdx);
});
