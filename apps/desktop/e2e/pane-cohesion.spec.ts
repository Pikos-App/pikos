/**
 * How the panes meet, measured in the drawn window: their scroll bars and scroll edges, the lines
 * between them, the weight of a hover against a selection, and where an empty pane's message sits.
 */

import type { Locator, Page } from "@playwright/test";

import { test as base, expect, openCalendarMode, openEditorForPage, quickAdd } from "./fixtures";

// Light mode's colours, stored rather than emulated, as design-polish.spec.ts does.
const appTest = base.extend({
  context: async ({ context }, use) => {
    await context.addInitScript(() => localStorage.setItem("pikos-theme", "light"));
    await use(context);
  },
});

async function computed(locator: Locator, property: string): Promise<string> {
  return locator.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);
}

function listOf(app: Page) {
  return app.getByRole("group", { name: "Inbox" });
}

function pageScrollerOf(app: Page) {
  return app
    .getByRole("textbox", { name: "Page content" })
    .locator("xpath=ancestor::div[contains(@class,'overflow-y-auto')][1]");
}

function listHeaderOf(app: Page) {
  return app
    .getByRole("toolbar", { name: "Page actions" })
    .locator("xpath=ancestor::div[contains(@class,'border-b')][1]");
}

function pageHeaderOf(app: Page) {
  return app.getByRole("group", { name: "Show" }).locator("..");
}

/** A page long enough to scroll several windows, opened with the caret in its body. */
async function openLongPage(app: Page, title: string) {
  await quickAdd(app, title);
  await openEditorForPage(app, title);
  const sentence = "The calendar keeps the wall clock a page was given. ";
  for (let i = 0; i < 30; i++) {
    await app.keyboard.insertText(sentence.repeat(4));
    await app.keyboard.press("Enter");
  }
}

/** The colour a fill is drawn as: its translucent layers laid over the first opaque ground. */
async function drawnBackground(locator: Locator): Promise<number[]> {
  return locator.evaluate((el) => {
    const channels = (css: string) => (css.match(/[\d.]+/g) ?? []).map(Number);
    const layers: number[][] = [];
    for (let node: Element | null = el; node; node = node.parentElement) {
      const [r = 0, g = 0, b = 0, a = 1] = channels(getComputedStyle(node).backgroundColor);
      if (a === 0) continue;
      layers.push([r, g, b, a]);
      if (a === 1) break;
    }
    let drawn = [255, 255, 255];
    for (const [r, g, b, a] of layers.reverse()) {
      drawn = [r, g, b].map((c, i) => c! * a! + drawn[i]! * (1 - a!));
    }
    return drawn;
  });
}

function luminance(rgb: readonly number[]): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function middleOf(box: { height: number; y: number }) {
  return box.y + box.height / 2;
}

appTest("a pane shows a thin scroll bar only while it scrolls", async ({ app }) => {
  await app.setViewportSize({ height: 700, width: 1280 });
  await openLongPage(app, "Scroll bar check");
  const scroller = pageScrollerOf(app);
  const bar = app.locator("[data-scroll-indicator]");

  await expect(bar).toHaveCSS("opacity", "0");

  await scroller.hover();
  await app.mouse.wheel(0, -400);
  await expect(bar).toHaveCSS("opacity", "1");
  expect(await computed(bar, "width")).toBe("6px");
  const scrollerBox = await scroller.boundingBox();
  const barBox = await bar.boundingBox();
  expect(barBox!.x + barBox!.width).toBeLessThanOrEqual(scrollerBox!.x + scrollerBox!.width);
  expect(barBox!.x + barBox!.width).toBeGreaterThan(scrollerBox!.x + scrollerBox!.width - 10);

  await expect(bar).toHaveCSS("opacity", "0", { timeout: 3000 });
});

appTest("a scroll the app makes itself draws no scroll bar", async ({ app }) => {
  await app.setViewportSize({ height: 700, width: 1280 });
  await openLongPage(app, "App scroll check");
  const scroller = pageScrollerOf(app);
  const bar = app.locator("[data-scroll-indicator]");
  await expect(bar).not.toHaveAttribute("data-scrolling", { timeout: 3000 });

  // A click outside the pane, as the one that opens a picker just before it scrolls itself.
  await pageHeaderOf(app).dispatchEvent("pointerdown");
  await scroller.evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        el.addEventListener("scroll", () => resolve(), { once: true });
        el.scrollTo({ top: 0 });
      })
  );

  await expect(bar).not.toHaveAttribute("data-scrolling");
});

appTest("a page's body fades under the toolbar only once it has scrolled", async ({ app }) => {
  await app.setViewportSize({ height: 700, width: 1280 });
  await openLongPage(app, "Scroll edge check");
  const scroller = pageScrollerOf(app);
  const edge = scroller.locator("[data-scroll-edge]");

  await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
  await expect(edge).toHaveCSS("opacity", "0");

  await scroller.evaluate((el) => el.scrollTo({ top: 400 }));
  await expect(edge).toHaveCSS("opacity", "1");
});

appTest("a Settings pane fades under the title bar only once it has scrolled", async ({ app }) => {
  await app.setViewportSize({ height: 500, width: 1280 });
  await app.getByRole("button", { exact: true, name: "Settings" }).click();
  const edge = app.getByRole("region", { name: "Settings" }).locator("[data-scroll-edge]");
  await expect(edge).toHaveCSS("opacity", "0");

  await edge.locator("..").evaluate((el) => el.scrollTo({ top: 200 }));

  await expect(edge).toHaveCSS("opacity", "1");
});

appTest("a week's dates drop out whole where the header has no room for them", async ({ app }) => {
  await openCalendarMode(app);
  const heading = app.getByRole("heading", { name: "Visible week" });
  const dates = heading.locator("span").last();
  await expect(dates).toBeInViewport({ ratio: 1 });

  await heading.evaluate((el) => {
    const month = el.querySelector("span")!;
    el.style.flex = "none";
    el.style.width = `${month.offsetWidth + 40}px`;
  });

  await expect(dates).not.toBeInViewport();
});

appTest("a page's title and details stay put while its body scrolls", async ({ app }) => {
  await app.setViewportSize({ height: 700, width: 1280 });
  await openLongPage(app, "Header check page");
  const title = app.getByRole("button", { name: "Page title" });

  await pageScrollerOf(app).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(title).toBeInViewport();
  await expect(pageHeaderOf(app)).not.toContainText("Header check page");
});

appTest("a hovered row is drawn lighter than the selected one", async ({ app }) => {
  await quickAdd(app, "Selected row");
  await quickAdd(app, "Hovered row");
  const selected = app.locator("[data-page-list-item]").filter({ hasText: "Selected row" });
  const hovered = app.locator("[data-page-list-item]").filter({ hasText: "Hovered row" });
  await selected.click();
  await hovered.hover();
  await expect(hovered).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  const ground = luminance(await drawnBackground(listOf(app)));
  const hover = luminance(await drawnBackground(hovered));
  const selection = luminance(await drawnBackground(selected));
  expect(ground - hover).toBeLessThan(ground - selection);
});

appTest("each pane divider is drawn once, a single hairline", async ({ app }) => {
  for (const name of ["Resize sidebar", "Resize page list"]) {
    const handle = app.getByRole("separator", { name });
    expect(await computed(handle, "border-right-width"), name).toBe("0px");
    expect(await computed(handle, "background-color"), name).toBe("rgba(0, 0, 0, 0)");
  }
});

appTest("the list's scroll rule is the pane divider's hairline", async ({ app }) => {
  await app.setViewportSize({ height: 500, width: 1280 });
  for (let n = 1; n <= 12; n++) await quickAdd(app, `Rule check ${n}`);
  await listOf(app).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(
    app.getByRole("heading", { exact: true, level: 1, name: "Inbox" })
  ).not.toBeInViewport();

  const divider = await computed(app.locator("nav").first(), "border-right-color");
  await expect(listHeaderOf(app)).toHaveCSS("border-bottom-color", divider);
});

appTest("the title bar's glyphs share one grey and one size", async ({ app }) => {
  const toggle = app.getByRole("button", { name: "Hide sidebar" });
  const search = app.getByRole("toolbar", { name: "Page actions" }).getByRole("button", {
    name: "Search",
  });
  expect(await computed(toggle, "color")).toBe(await computed(search, "color"));

  for (const name of ["Show page", "Show calendar"]) {
    const glyph = app.getByRole("button", { name }).locator("svg");
    expect(await glyph.getAttribute("width"), name).toBe("16");
  }
});

appTest(
  "the view control ends the bar in both views, as far in as the title starts",
  async ({ app }) => {
    await quickAdd(app, "bar check");
    await openEditorForPage(app, "bar check");
    await expect(app.getByRole("button", { name: "More" })).toBeVisible();
    const control = app.getByRole("group", { name: "Show" });
    const onPage = (await control.boundingBox())!;

    await openCalendarMode(app);
    const onCalendar = (await control.boundingBox())!;
    const bar = (await pageHeaderOf(app).boundingBox())!;
    const month = app.getByRole("heading", { name: "Visible week" }).locator("span").first();
    const title = (await month.boundingBox())!;

    expect(onCalendar.x).toBe(onPage.x);
    const endInset = bar.x + bar.width - (onCalendar.x + onCalendar.width);
    expect(title.x - bar.x).toBeCloseTo(endInset, 0);
  }
);

appTest("an empty list's message is centred level with the empty page's", async ({ app }) => {
  // The icon, the message and the lines under it, as one block.
  const emptyStateOf = (message: string) => app.getByText(message).locator("xpath=../..");
  const list = (await emptyStateOf("Nothing here yet").boundingBox())!;
  const page = (await emptyStateOf("Select a page to start editing").boundingBox())!;

  expect(Math.abs(middleOf(list) - middleOf(page))).toBeLessThan(2);
});
