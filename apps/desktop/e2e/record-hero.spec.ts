/**
 * Records the home page's video: one sentence typed, landing on the calendar, then opened and written
 * in, a page from the list dragged onto a day, and a page that's already happened ticked off. Seeded by `marketing`. Each theme is taken at a small window, so its words
 * can be read at the size the page shows it, and again at the narrowest window for phones.
 *
 * The landing is the moment a viewer has to catch, muted and within a few seconds, so it comes by
 * about three seconds and holds with nothing else moving.
 *
 * Every take ends on the calendar it opened on, and scripts/record.sh fades the last frame into the first.
 *
 * Usage: pnpm record:hero
 */

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { mod } from "./fixtures";
import {
  clickLocator,
  dragLocatorTo,
  moveTo,
  moveToLocator,
  openFramedWeek,
  parkCursor,
  recordTake,
  typeSlowly,
  weekRegion,
} from "./recording";
import type { TakeCuts } from "./recording";

const SENTENCE = "Call the dentist tomorrow 3pm";
const NOTES = ["Schedule a cleaning", "Ask about Saturday hours"];

/**
 * Just after Monday's swim, so the tick lands on something that's over, and today and tomorrow both
 * fit the narrowest window's three days.
 */
const NOW = new Date("2026-03-16T13:45:00");
const DONE_TITLE = "Swim";

/** Dragged from the list onto Thursday at 2, an hour nothing else is in. */
const DRAGGED_TITLE = "Order the cake";

/** With hours this tall, opening at 11 puts tomorrow at 3 pm below the middle and clear of the edge. */
const TOP_HOUR = 11;
const HOUR_HEIGHT = 76;

/** Wall-clock moments of the story, in ms. */
interface StoryBeats {
  /** The whole sentence is typed and lit: the one still that explains Pikos alone. */
  sentenceLitAt: number;
}

async function recordWide(page: Page): Promise<TakeCuts> {
  await openFramedWeek(page, { hourHeight: HOUR_HEIGHT, topHour: TOP_HOUR });
  await narrowPanel(page, "Resize sidebar", 30);
  await narrowPanel(page, "Resize page list", 100);

  const opensAt = Date.now();
  const { sentenceLitAt } = await playStory(page, { dragFromList: true });

  return { opensAt, posterAt: sentenceLitAt };
}

/**
 * Narrows the folder sidebar and the page list before the take opens, so all three panels show and
 * a weekday's column still fits a whole title.
 */
async function narrowPanel(page: Page, divider: string, by: number) {
  const box = await page.getByRole("separator", { name: divider }).boundingBox();
  if (!box) throw new Error(`no divider labelled ${divider} to drag`);

  const x = box.x + box.width / 2;
  await page.mouse.move(x, 300);
  await page.mouse.down();
  await page.mouse.move(x - by, 300, { steps: 5 });
  await page.mouse.up();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(600);
}

/**
 * The whole window throughout, with no move in: at the narrowest window a block reads at a phone's
 * size. Scaled to the size the site serves.
 */
async function recordNarrow(page: Page): Promise<TakeCuts> {
  await openFramedWeek(page, { hourHeight: HOUR_HEIGHT, topHour: TOP_HOUR });

  const opensAt = Date.now();
  const { sentenceLitAt } = await playStory(page);

  return { camera: "scale=800:1000:flags=lanczos", opensAt, posterAt: sentenceLitAt };
}

/** The phone cut has no page list on screen, so only the wide one drags from it. */
async function playStory(page: Page, { dragFromList = false } = {}): Promise<StoryBeats> {
  await page.waitForTimeout(200);

  await page.keyboard.press(mod("Mod+n"));
  await page.waitForTimeout(250);
  await typeSlowly(page, SENTENCE);
  await page.waitForTimeout(400);
  const sentenceLitAt = Date.now();
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");

  const block = weekRegion(page).getByRole("button", { name: /^Call the dentist, 3/ });
  await expect(block).toBeInViewport();
  await page.waitForTimeout(2000);

  await moveToLocator(page, block);
  await page.evaluate(() => window.__clickCursor());
  await block.dblclick();
  const editor = page.getByRole("textbox", { name: "Page content" });
  await editor.waitFor();
  await page.waitForTimeout(300);

  await clickLocator(page, editor);
  await typeNotes(page);
  await page.waitForTimeout(800);

  await page.keyboard.press(mod("Mod+Shift+c"));
  await expect(block).toBeInViewport();
  await page.waitForTimeout(500);

  if (dragFromList) {
    await dragOntoThursday(page, DRAGGED_TITLE);
    await page.waitForTimeout(900);
  }

  await tickBlock(page, DONE_TITLE);
  await page.waitForTimeout(700);

  await parkCursor(page);
  await page.waitForTimeout(1600);

  return { sentenceLitAt };
}

/** Bullets, not a checklist: the page is already the task, and a second tier of boxes reads as noise. */
async function typeNotes(page: Page) {
  const editor = page.getByRole("textbox", { name: "Page content" });

  await typeSlowly(page, "- ");
  for (const [i, line] of NOTES.entries()) {
    if (i > 0) await page.keyboard.press("Enter");
    await typeSlowly(page, line, 45);
  }

  await expect(editor.getByRole("listitem")).toHaveCount(NOTES.length);
}

async function dragOntoThursday(page: Page, title: string) {
  const week = weekRegion(page);
  const thursday = await week
    .getByRole("button", { name: /^Team meeting/ })
    .nth(1)
    .boundingBox();
  const twoPm = await week.getByText("2 PM", { exact: true }).boundingBox();
  if (!thursday || !twoPm) throw new Error("Thursday's meeting or the 2 PM label isn't on screen");

  const source = page.getByRole("group", { name: "Inbox" }).getByText(title, { exact: true });
  await dragLocatorTo(
    page,
    source,
    thursday.x + thursday.width / 2,
    twoPm.y + twoPm.height / 2 + 2
  );

  await expect(week.getByRole("button", { name: new RegExp(`^${title}, 2`) })).toBeInViewport();
}

async function tickBlock(page: Page, title: string) {
  const titleBox = await weekRegion(page).getByText(title).boundingBox();
  if (!titleBox) throw new Error(`no calendar block titled ${title}`);

  const checkbox = { x: titleBox.x - 10, y: titleBox.y + titleBox.height / 2 };
  await moveTo(page, checkbox.x, checkbox.y);
  await page.evaluate(() => window.__clickCursor());
  await page.mouse.click(checkbox.x, checkbox.y);
}

for (const theme of ["dark", "light"] as const) {
  test(`record hero, ${theme} mode @recording`, async ({ browser }) => {
    await recordTake(
      browser,
      {
        hourHeight: HOUR_HEIGHT,
        name: `hero-${theme}`,
        now: NOW,
        theme,
        viewport: { height: 750, width: 1200 },
      },
      recordWide
    );
  });

  test(`record hero, ${theme} mode, narrow @recording`, async ({ browser }) => {
    await recordTake(
      browser,
      {
        hourHeight: HOUR_HEIGHT,
        name: `hero-narrow-${theme}`,
        now: NOW,
        theme,
        viewport: { height: 700, width: 560 },
      },
      recordNarrow
    );
  });
}
