/**
 * Takes the home page's feature pictures, one window per feature in each theme. Seeded by
 * `marketing`. scripts/record.sh crops them to what the page shows; a crop that no longer fits its
 * dialog fails here rather than publishing half of one.
 *
 * Usage: pnpm record:features
 */

import { mkdirSync } from "fs";
import { join } from "path";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { mod } from "./fixtures";
import { weekRegion } from "./recording";

const SHOTS_DIR = join(import.meta.dirname, "..", "recordings", "features");

const NOW = new Date("2026-03-16T13:45:00");
const VIEWPORT = { height: 650, width: 1040 };
const PIXELS_PER_POINT = 3;
const HOUR_HEIGHT = 76;
const FOLDED_BAND_HEIGHT = 40;
/** Five hours under the folded morning, less a sliver, so 11 AM is the first label in view. */
const SCROLL_TOP = FOLDED_BAND_HEIGHT + 5 * HOUR_HEIGHT - 12;

/** The part of the window scripts/record.sh keeps for a phone, in points. */
const PHONE_CROP = { left: 200, top: 150, width: 640 };

async function openWeek(page: Page) {
  await page.keyboard.press(mod("Mod+Shift+c"));
  const grid = weekRegion(page).getByLabel("Time grid", { exact: true });
  await expect(grid).toBeVisible();
  await page.waitForTimeout(800);
  await grid.evaluate((el, top) => {
    el.scrollTop = top;
  }, SCROLL_TOP);
}

async function expectDialogFillsPhoneCrop(page: Page) {
  const box = await page.getByRole("dialog").first().boundingBox();
  if (!box) throw new Error("no dialog is open");

  expect(Math.abs(box.x - PHONE_CROP.left)).toBeLessThan(2);
  expect(Math.abs(box.y - PHONE_CROP.top)).toBeLessThan(2);
  expect(Math.abs(box.width - PHONE_CROP.width)).toBeLessThan(3);
}

async function typeLines(page: Page, lines: string[]) {
  for (const [i, line] of lines.entries()) {
    if (i > 0) await page.keyboard.press("Enter");
    await page.keyboard.type(line, { delay: 15 });
  }
}

const shots: Record<string, (page: Page) => Promise<void>> = {
  async capture(page) {
    await openWeek(page);
    await page.keyboard.press(mod("Mod+n"));
    await page.waitForTimeout(300);
    await page.keyboard.type("Water the plants every sunday 9am #home", { delay: 30 });
    await page.waitForTimeout(800);
    await expectDialogFillsPhoneCrop(page);
  },

  async meeting(page) {
    await page.getByRole("navigation").getByText("Team", { exact: true }).first().click();
    await page.getByRole("group", { name: "Team" }).getByText("Team meeting").first().click();
    const editor = page.getByRole("textbox", { name: "Page content" });
    await editor.click();
    await page.waitForTimeout(300);
    await page.keyboard.press(mod("Mod+ArrowDown"));
    await page.keyboard.press("End");
    await page.waitForTimeout(300);
    await page.keyboard.press("Enter");
    await typeLines(page, ["- Sam's launch went out on time", "Report review moves to Thursday"]);
  },

  async search(page) {
    await openWeek(page);
    await page.keyboard.press(mod("Mod+k"));
    await page.waitForTimeout(300);
    await page.keyboard.type("garden", { delay: 40 });
    await page.waitForTimeout(800);
    await expectDialogFillsPhoneCrop(page);
  },

  async write(page) {
    await page.getByText("Order the cake").click();
    const editor = page.getByRole("textbox", { name: "Page content" });
    await editor.click();
    await page.keyboard.press(mod("Mod+a"));
    await page.keyboard.press("Backspace");
    await typeLines(page, [
      "## Before Saturday",
      "- Chocolate, enough for twelve",
      "Candles are in the kitchen drawer",
      "",
    ]);
    await page.keyboard.type("Jo's present is in [[Gift", { delay: 40 });
  },
};

for (const theme of ["dark", "light"] as const) {
  for (const [name, set] of Object.entries(shots)) {
    test(`picture of ${name}, ${theme} mode @recording-features`, async ({ browser }) => {
      const ctx = await browser.newContext({
        deviceScaleFactor: PIXELS_PER_POINT,
        viewport: VIEWPORT,
      });
      const page = await ctx.newPage();
      await page.addInitScript(
        ([chosenTheme, density]) => {
          localStorage.setItem("pikos-theme", chosenTheme);
          localStorage.setItem("pikos:calendarDensity", density);
          localStorage.setItem("pikos:leftPanelWidth", "180");
          localStorage.setItem("pikos:midPanelWidth", "240");
        },
        [theme, String(HOUR_HEIGHT)] as const
      );
      await page.clock.install({ time: NOW });
      await page.clock.resume();
      await page.goto("/");
      await page.waitForSelector('[role="main"][aria-label="Workspace"]');
      await page.evaluate(() => {
        document.documentElement.spellcheck = false;
      });
      await page.waitForTimeout(600);

      await set(page);
      await page.mouse.move(0, 0);
      await page.waitForTimeout(600);
      if (name === "meeting") {
        await page.evaluate(() => {
          for (const el of document.querySelectorAll("*")) if (el.scrollTop > 0) el.scrollTop = 0;
        });
      }
      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.screenshot({ path: join(SHOTS_DIR, `${name}-${theme}.png`) });
      await ctx.close();
    });
  }
}
