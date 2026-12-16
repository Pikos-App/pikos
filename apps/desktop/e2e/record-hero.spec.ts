/**
 * Records the home page's video: one sentence typed, landing on the calendar, opened and given a
 * checklist, then ticked. Seeded by `marketing`. Each theme is taken at a small window, so its words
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
  frameFromHour,
  moveTo,
  moveToLocator,
  openFramedWeek,
  parkCursor,
  recordTake,
  typeSlowly,
  weekRegion,
} from "./recording";
import type { TakeCuts } from "./recording";

const SENTENCE = "Call the dentist thursday 3pm";
const CHECKLIST = ["Bring the insurance card", "Ask about whitening"];

/** With hours this tall, opening at 11 puts Thursday 3 pm below the middle and clear of the edge. */
const TOP_HOUR = 11;
const HOUR_HEIGHT = 76;

/** Wall-clock moments of the story, in ms. */
interface StoryBeats {
  backOnCalendarAt: number;
  landedAt: number;
  pageOpenedAt: number;
  /** The whole sentence is typed and lit: the one still that explains Pikos alone. */
  sentenceLitAt: number;
}

async function recordWide(page: Page): Promise<TakeCuts> {
  await openFramedWeek(page, { hourHeight: HOUR_HEIGHT, topHour: TOP_HOUR });
  await narrowPageList(page);
  await openCompleted(page);

  const opensAt = Date.now();
  const { sentenceLitAt } = await playStory(page);

  return { opensAt, posterAt: sentenceLitAt };
}

/** Drags the list to its narrowest, so a weekday's column fits the whole title. */
async function narrowPageList(page: Page) {
  const divider = await page.getByRole("separator", { name: "Resize page list" }).boundingBox();
  if (!divider) throw new Error("the page list has no divider to drag");

  const x = divider.x + divider.width / 2;
  await page.mouse.move(x, 300);
  await page.mouse.down();
  await page.mouse.move(x - 100, 300, { steps: 5 });
  await page.mouse.up();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(600);
}

/** Ticking the page then moves its row under a done one, so it reads as done in the list as well. */
async function openCompleted(page: Page) {
  await page.getByRole("button", { name: /^Completed/ }).click();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
}

/** The narrowest window shows three days at a time, so this one opens on the days that hold Thursday. */
async function recordNarrow(page: Page): Promise<TakeCuts> {
  await openFramedWeek(page, { hourHeight: HOUR_HEIGHT, topHour: TOP_HOUR });
  await page.getByRole("button", { name: /^Next / }).click();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(600);
  await frameFromHour(page, TOP_HOUR, HOUR_HEIGHT);
  await page.waitForTimeout(400);

  const opensAt = Date.now();
  const beats = await playStory(page);

  return { camera: closeUp(opensAt, beats), opensAt, posterAt: beats.sentenceLitAt };
}

/**
 * An ffmpeg filter that moves in on Thursday once the page lands, since a phone shows the whole
 * window too small to read a block. The block sits bottom left and the page's text top left.
 */
function closeUp(opensAt: number, beats: StoryBeats): string {
  const seconds = (at: number) => ((at - opensAt) / 1000).toFixed(2);
  const progress = `clip((it-${seconds(beats.landedAt)})/0.6,0,1)`;
  const zoom = `1+0.4*pow(${progress},2)*(3-2*${progress})`;
  const onPage = `between(it,${seconds(beats.pageOpenedAt)},${seconds(beats.backOnCalendarAt)})`;

  return `zoompan=d=1:fps=30:s=800x1000:z='${zoom}':x=0:y='if(${onPage},0,ih-ih/zoom)'`;
}

async function playStory(page: Page): Promise<StoryBeats> {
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
  const landedAt = Date.now();
  await page.waitForTimeout(2000);

  await moveToLocator(page, block);
  await page.evaluate(() => window.__clickCursor());
  await block.dblclick();
  const editor = page.getByRole("textbox", { name: "Page content" });
  await editor.waitFor();
  const pageOpenedAt = Date.now();
  await page.waitForTimeout(300);

  await clickLocator(page, editor);
  await typeChecklist(page);
  await page.waitForTimeout(800);

  await page.keyboard.press(mod("Mod+Shift+c"));
  await expect(block).toBeInViewport();
  const backOnCalendarAt = Date.now();
  await page.waitForTimeout(500);

  await tickBlock(page, "Call the dentist");
  await page.waitForTimeout(700);

  await parkCursor(page);
  await page.waitForTimeout(1600);

  return { backOnCalendarAt, landedAt, pageOpenedAt, sentenceLitAt };
}

/** Typed the way a person makes one, so each box appears as its line starts. */
async function typeChecklist(page: Page) {
  const editor = page.getByRole("textbox", { name: "Page content" });

  await typeSlowly(page, "[ ] ");
  for (const [i, item] of CHECKLIST.entries()) {
    if (i > 0) await page.keyboard.press("Enter");
    await typeSlowly(page, item, 45);
  }

  await expect(editor.getByRole("checkbox")).toHaveCount(CHECKLIST.length);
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
        theme,
        viewport: { height: 625, width: 1000 },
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
        theme,
        viewport: { height: 700, width: 560 },
      },
      recordNarrow
    );
  });
}
