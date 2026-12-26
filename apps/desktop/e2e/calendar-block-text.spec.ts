/** What a calendar block shows when it is too short or too narrow for all of its text. */

import type { Locator, Page } from "@playwright/test";

import {
  test as appTest,
  centreInView,
  expect,
  gutterLabel,
  openCalendarMode,
  quickAdd,
} from "./fixtures";

const DENSITIES = [30, 40, 52, 64];

async function openWith(app: Page, density: number, textSize: number, hour: number) {
  await app.evaluate(
    ([d, s]) => {
      localStorage.setItem("pikos:calendarDensity", JSON.stringify(d));
      localStorage.setItem("pikos:calendarTextSize", JSON.stringify(s));
    },
    [density, textSize]
  );
  await app.reload();
  await openCalendarMode(app);
  await centreInView(gutterLabel(app, hour));
}

function blockOf(app: Page, title: string) {
  return app
    .getByRole("region", { name: "Week calendar" })
    .getByRole("button", { name: new RegExp(`^${title}, `) });
}

/** The time a block's time row shows: the text of each part whose letters lie inside the row. */
async function shownTime(block: Locator) {
  return block.locator("[data-block-time]").evaluate((row) => {
    const box = row.getBoundingClientRect();
    const shown: string[] = [];
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      const text = range.getBoundingClientRect();
      const clip = walker.currentNode.parentElement!.parentElement!.getBoundingClientRect();
      const isInRow = text.top < box.bottom - 1 && text.top < clip.bottom - 1 && clip.width > 1;
      if (!isInRow) continue;
      const isWhole = text.right <= box.right + 1 && text.left >= box.left - 1;
      shown.push(`${walker.currentNode.textContent}${isWhole ? "" : " (cut)"}`);
    }
    return shown.join(" | ");
  });
}

for (const textSize of [12, 28]) {
  appTest(
    `a quarter-hour block's text is never taller than the block at text size ${textSize}`,
    async ({ app, storage }) => {
      appTest.skip(storage !== "bridge", "reloads, and the mock keeps nothing across a reload");
      await app.setViewportSize({ height: 900, width: 1440 });
      await quickAdd(app, "Gym class today at 2pm for 15m");
      for (const density of DENSITIES) {
        await openWith(app, density, textSize, 14);
        const block = blockOf(app, "Gym class");
        await expect(block).toBeVisible();
        const line = await block.evaluate((el) => {
          const title = el.querySelector("[data-block-line] span")!;
          const box = el.getBoundingClientRect();
          const text = title.getBoundingClientRect();
          return {
            fontSize: parseFloat(getComputedStyle(title).fontSize),
            height: box.height,
            offCentre: Math.abs(text.top + text.height / 2 - (box.top + box.height / 2)),
          };
        });
        expect(line.fontSize, `density ${density}`).toBeLessThanOrEqual(line.height);
        expect(line.offCentre, `density ${density}`).toBeLessThan(line.height * 0.06);
      }
    }
  );
}

appTest(
  "a block too narrow for its time range shows the start time, whole",
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "reloads, and the mock keeps nothing across a reload");
    await app.setViewportSize({ height: 900, width: 1440 });
    await quickAdd(app, "Design review today at 10am for 90m");
    await openWith(app, 64, 12, 10);
    expect(await shownTime(blockOf(app, "Design review"))).toMatch(/^10.11:30am$/);

    await openWith(app, 64, 28, 10);
    expect(await shownTime(blockOf(app, "Design review"))).toBe("10am");
  }
);

appTest("a title that fits by wrapping isn't hyphenated", async ({ app, storage }) => {
  appTest.skip(storage !== "bridge", "reloads, and the mock keeps nothing across a reload");
  await app.setViewportSize({ height: 900, width: 1440 });
  await quickAdd(app, "Review the command palette today at 10am for 2h");
  await openWith(app, 64, 16, 10);
  const title = blockOf(app, "Review the command palette").locator("[data-block-title]");
  await expect(title).toBeVisible();
  expect(await splitWords(title)).toEqual([]);
});

appTest("a title shown whole over two lines has no ellipsis", async ({ app, storage }) => {
  appTest.skip(storage !== "bridge", "reloads, and the mock keeps nothing across a reload");
  await app.setViewportSize({ height: 900, width: 1440 });
  await quickAdd(app, "Dinner with Samantha today at 10am for 2h");
  await openWith(app, 64, 14, 10);
  const title = blockOf(app, "Dinner with Samantha").locator("[data-block-title]");
  await expect(title).toBeVisible();

  const drawn = await title.screenshot();
  await title.evaluate((el) => el.style.setProperty("-webkit-line-clamp", "none"));
  expect((await title.screenshot()).equals(drawn), "the clamp changes nothing").toBe(true);
});

/** The words of a title whose letters sit on more than one of its lines. */
async function splitWords(title: Locator) {
  return title.evaluate((el) => {
    const split: string[] = [];
    const box = el.getBoundingClientRect();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent!;
      for (const word of text.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(walker.currentNode, word.index);
        range.setEnd(walker.currentNode, word.index + word[0].length);
        const shownLines = [...range.getClientRects()].filter((r) => r.top < box.bottom - 1);
        if (shownLines.length > 1) split.push(word[0]);
      }
    }
    return split;
  });
}

appTest(
  "a first word wider than its block ends in an ellipsis, not in the middle of the word",
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "reloads, and the mock keeps nothing across a reload");
    await app.setViewportSize({ height: 900, width: 1440 });
    await quickAdd(app, "Implement search today at 10am for 2h");
    await openWith(app, 64, 28, 10);
    const title = blockOf(app, "Implement search").locator("[data-block-title]");
    await expect(title).toBeVisible();

    expect(await splitWords(title)).toEqual([]);
    const fit = await title.evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      lineHeight: parseFloat(getComputedStyle(el).lineHeight),
      overflow: el.scrollWidth - el.clientWidth,
    }));
    expect(fit.overflow).toBeLessThanOrEqual(0);
    expect(fit.height, "the second word takes the second line").toBeCloseTo(fit.lineHeight * 2, 0);

    await openWith(app, 64, 14, 10);
    await expect(title).toHaveText("Implement search");
    const zoomed = title.locator("xpath=ancestor::*[contains(@style, '--calendar-zoom')][1]");
    await zoomed.evaluate((el: HTMLElement) => el.style.setProperty("--calendar-zoom", "2.15"));
    await expect
      .poll(() => splitWords(title), { message: "a text size that arrives later" })
      .toEqual([]);
  }
);

appTest("a block drawn over another leaves its time whole", async ({ app, storage }) => {
  appTest.skip(storage !== "bridge", "reloads, and the mock keeps nothing across a reload");
  await app.setViewportSize({ height: 900, width: 1440 });
  await quickAdd(app, "File estimated tax payment today at 9am for 1h");
  await quickAdd(app, "Standup today at 9:30am for 15m");
  await openWith(app, 88, 14, 9);

  const time = (await blockOf(app, "File estimated tax payment")
    .locator("[data-block-time]")
    .boundingBox())!;
  const over = (await blockOf(app, "Standup").boundingBox())!;
  expect(time.y + time.height).toBeLessThanOrEqual(over.y + 1);
});
