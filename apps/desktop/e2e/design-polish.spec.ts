/**
 * The Mac's design polish (guides/desktop-design-polish.md), measured in the drawn window: what a
 * stylesheet can get wrong while every class name still reads right, as a weight a type class
 * overrides or a shadow another class beats.
 */

import type { Locator, Page } from "@playwright/test";

import {
  test as base,
  centreInView,
  expect,
  gutterLabel,
  isMacBrowser,
  mod,
  openCalendarMode,
  openEditorForPage,
  quickAdd,
} from "./fixtures";

// The colours measured here are light mode's. Stored rather than emulated, since Linux hides
// System and always starts dark.
const appTest = base.extend({
  context: async ({ context }, use) => {
    await context.addInitScript(() => localStorage.setItem("pikos-theme", "light"));
    await use(context);
  },
});

function calendarOf(app: Page) {
  return app.getByRole("region", { name: "Week calendar" });
}

async function computed(locator: Locator, property: string): Promise<string> {
  return locator.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);
}

appTest(
  "Quick Add and the menus float on the hairline ring and the two-layer shadow",
  async ({ app }) => {
    await quickAdd(app, "Shadow check today");

    await app.keyboard.press(mod("Mod+n"));
    const panel = app.getByRole("dialog", { name: "Quick Add" });
    await expect(panel).toBeVisible();
    const panelShadow = await computed(panel, "box-shadow");
    expect(panelShadow, "the hairline ring").toContain("0px 0px 0px 0.5px");
    expect(panelShadow, "the far layer").toContain("0px 18px 48px");
    await app.keyboard.press("Escape");
    await expect(panel).not.toBeVisible();

    await app.getByText("Shadow check", { exact: true }).click({ button: "right" });
    const menu = app.getByRole("menu").first();
    await expect(menu).toBeVisible();
    expect(await computed(menu, "box-shadow")).toContain("0px 18px 48px");

    const item = menu.getByRole("menuitem").first();
    expect(await computed(item, "font-size")).toBe("13px");
    expect(await item.evaluate((el: HTMLElement) => el.offsetHeight)).toBe(26);
  }
);

appTest(
  "a confirmation, the slash menu and the find bar float on the menus' ground, borderless",
  async ({ app }) => {
    await quickAdd(app, "Float check");
    const row = app.locator("[data-page-list-item]").filter({ hasText: "Float check" });

    await row.click({ button: "right" });
    const menu = app.getByRole("menu").first();
    await expect(menu).toBeVisible();
    const ground = await computed(menu, "background-color");
    await app.keyboard.press("Escape");

    async function expectFloating(surface: Locator, radius: string) {
      await expect(surface).toBeVisible();
      expect(await computed(surface, "background-color")).toBe(ground);
      expect(await computed(surface, "border-top-width")).toBe("0px");
      expect(await computed(surface, "border-top-left-radius")).toBe(radius);
      expect(await computed(surface, "box-shadow")).toContain("0px 18px 48px");
    }

    await openEditorForPage(app, "Float check");
    await app.keyboard.press(mod("Mod+f"));
    await expectFloating(app.getByPlaceholder("Find…").locator(".."), "8px");
    await app.keyboard.press("Escape");

    await openEditorForPage(app, "Float check");
    await app.keyboard.type("/");
    await expectFloating(app.locator(".slash-menu"), "8px");
    await app.keyboard.press("Escape");

    await row.click({ button: "right" });
    await app.getByRole("menuitem", { name: "Delete" }).click();
    await app.getByRole("button", { exact: true, name: "Trash" }).click();
    await app.getByRole("button", { name: "More actions for Float check" }).click();
    await app.getByRole("menuitem", { name: "Delete forever…" }).click();
    await expectFloating(app.getByRole("alertdialog"), "12px");
  }
);

appTest("a list row's title is 14 medium and its date 12", async ({ app }) => {
  await quickAdd(app, "Row type check today at 9pm");

  const title = app.getByText("Row type check", { exact: true });
  await expect(title).toBeVisible();
  expect(await computed(title, "font-size")).toBe("14px");
  expect(await computed(title, "font-weight")).toBe("500");

  const date = app.getByRole("button", { name: /^Date: .*Row type check/ });
  expect(await computed(date, "font-size")).toBe("12px");
});

appTest("the sidebar opens 220 wide", async ({ app }) => {
  const box = (await app.locator("nav").first().boundingBox())!;
  expect(Math.round(box.width)).toBe(220);
});

appTest("the list's header draws no rule while the list's title is in view", async ({ app }) => {
  const header = app
    .getByRole("toolbar", { name: "Page actions" })
    .locator("xpath=ancestor::div[contains(@class,'border-b')][1]");
  expect(await computed(header, "border-bottom-width")).toBe("1px");
  expect(await computed(header, "border-bottom-color")).toBe("rgba(0, 0, 0, 0)");
});

appTest("a block's time starts under its title, not under its checkbox", async ({ app }) => {
  await quickAdd(app, "Aligned block today at 10am for 2h");
  await openCalendarMode(app);
  await centreInView(gutterLabel(app, 10));
  const block = calendarOf(app).getByRole("button", { name: /^Aligned block, / });
  await expect(block).toBeVisible();

  const title = (await block.locator("[data-block-title]").boundingBox())!;
  const time = (await block.locator("[data-block-time]").boundingBox())!;
  expect(Math.abs(time.x - title.x)).toBeLessThan(1);
});

appTest(
  "a half-hour block's checkbox and title sit level with the taller block beside it",
  async ({ app }) => {
    await app.setViewportSize({ height: 900, width: 1440 });
    await quickAdd(app, "Tall block today at 2pm for 1h");
    await quickAdd(app, "Short block today at 2pm for 30m");
    await openCalendarMode(app);
    await centreInView(gutterLabel(app, 14));
    const tall = calendarOf(app).getByRole("button", { name: /^Tall block, / });
    const short = calendarOf(app).getByRole("button", { name: /^Short block, / });
    await expect(short).toBeVisible();

    const tallBox = (await tall.locator(".task-checkbox").boundingBox())!;
    const shortBox = (await short.locator(".task-checkbox").boundingBox())!;
    expect(Math.abs(shortBox.y - tallBox.y)).toBeLessThan(1);

    const tallTitle = (await tall.locator("[data-block-title]").boundingBox())!;
    const shortTitle = (await short.locator("[data-block-line] span").first().boundingBox())!;
    expect(Math.abs(shortTitle.y - tallTitle.y)).toBeLessThan(1);
  }
);

appTest(
  "a quarter-hour block's checkbox sits on its centre, as an all-day chip's does",
  async ({ app }) => {
    await app.setViewportSize({ height: 900, width: 1440 });
    await quickAdd(app, "Quarter block today at 2pm for 15m");
    await openCalendarMode(app);
    await centreInView(gutterLabel(app, 14));
    const block = calendarOf(app).getByRole("button", { name: /^Quarter block, / });
    await expect(block).toBeVisible();

    const blockBox = (await block.boundingBox())!;
    const checkbox = (await block.locator(".task-checkbox").boundingBox())!;
    const offCentre = checkbox.y + checkbox.height / 2 - (blockBox.y + blockBox.height / 2);
    expect(Math.abs(offCentre)).toBeLessThan(0.25);
  }
);

appTest(
  "a one-line block gives its whole line to a title that doesn't fit, and drops its start time",
  async ({ app }) => {
    await app.setViewportSize({ height: 900, width: 1440 });
    await quickAdd(app, "Standup with the platform team today at 9:30am for 15m");
    await openCalendarMode(app);
    await centreInView(gutterLabel(app, 9));
    const line = calendarOf(app)
      .getByRole("button", { name: /^Standup with the platform team, / })
      .locator("[data-block-line]");
    await expect(line).toBeVisible();

    const title = line.locator("span").first();
    const time = line.locator("span").last();
    await expect(time).toHaveText("9:30am");

    const lineBox = (await line.boundingBox())!;
    const titleBox = (await title.boundingBox())!;
    const timeBox = (await time.boundingBox())!;
    // Wrapped to the line the block clips, under its title rather than beside it.
    expect(timeBox.y).toBeGreaterThan(lineBox.y + lineBox.height / 2);
    expect(titleBox.x + titleBox.width).toBeGreaterThan(lineBox.x + lineBox.width - 2);
  }
);

appTest(
  "one-line blocks whose titles fit end their start times at one right edge",
  async ({ app }) => {
    await app.setViewportSize({ height: 900, width: 1440 });
    await quickAdd(app, "Chiro today at 9:30am for 15m");
    await quickAdd(app, "Gym today at 11am for 15m");
    await openCalendarMode(app);
    await centreInView(gutterLabel(app, 10));
    const lineOf = (name: string) =>
      calendarOf(app)
        .getByRole("button", { name: new RegExp(`^${name}, `) })
        .locator("[data-block-line]");
    const chiro = lineOf("Chiro");
    const gym = lineOf("Gym");
    await expect(chiro).toBeVisible();
    await expect(gym).toBeVisible();

    const rightEdge = async (line: typeof chiro) => {
      const time = (await line.locator("span").last().boundingBox())!;
      const box = (await line.boundingBox())!;
      expect(time.y).toBeLessThan(box.y + box.height / 2);
      return time.x + time.width;
    };
    const chiroEdge = await rightEdge(chiro);
    const gymEdge = await rightEdge(gym);
    expect(Math.abs(chiroEdge - gymEdge)).toBeLessThan(1);
    const chiroBox = (await chiro.boundingBox())!;
    expect(chiroEdge).toBeGreaterThan(chiroBox.x + chiroBox.width - 1);
  }
);

appTest("a button is 24 tall with a 6pt corner and 12/500 text", async ({ app }) => {
  await app.keyboard.press(mod("Mod+n"));
  const add = app.getByRole("dialog", { name: "Quick Add" }).getByRole("button", { name: "Add" });
  await expect(add).toBeVisible();

  expect(Math.round((await add.boundingBox())!.height)).toBe(24);
  expect(await computed(add, "border-top-left-radius")).toBe("6px");
  expect(await computed(add, "font-size")).toBe("12px");
  expect(await computed(add, "font-weight")).toBe("500");
});

appTest(
  "the week's day header keeps one height with and without today's circle",
  async ({ app }) => {
    await openCalendarMode(app);
    const calendar = calendarOf(app);
    const today = calendar.locator(".bg-interactive-fill.rounded-full");
    await expect(today).toBeVisible();
    const header = calendar
      .getByRole("button", { name: /^[A-Z][a-z]+day, [A-Z][a-z]+ \d+$/ })
      .first();
    const thisWeek = (await header.boundingBox())!.height;

    const circle = (await today.boundingBox())!;
    expect(circle.width).toBe(circle.height);

    await app.getByRole("button", { exact: true, name: "Next week" }).click();
    await expect(today).toHaveCount(0);
    expect((await header.boundingBox())!.height).toBe(thisWeek);
  }
);

appTest("a keycap is one cap in the system font at 11/500", async ({ app }) => {
  await app.keyboard.press(mod("Mod+n"));
  const cap = app.getByRole("dialog", { name: "Quick Add" }).locator("kbd").first();
  await expect(cap).toBeVisible();

  expect(await computed(cap, "font-size")).toBe("11px");
  expect(await computed(cap, "font-weight")).toBe("500");
  expect(await computed(cap, "font-family")).toContain("apple-system");
  expect(await computed(cap, "background-color")).toBe("rgba(0, 0, 0, 0)");
});

appTest(
  "the palette writes a shortcut as its glyphs alone, modifiers in the platform's order",
  async ({ app }) => {
    await app.keyboard.press(mod("Mod+k"));
    await app
      .getByRole("dialog")
      .getByPlaceholder("Search pages, or > for commands…")
      .fill(">calendar");
    // Registered as Mod+Shift+C; the Mac writes ⇧ before ⌘, elsewhere Ctrl comes first.
    const label = isMacBrowser ? "⇧⌘C" : "Ctrl+Shift+C";
    const keys = app.getByRole("dialog").locator("kbd", { hasText: label }).first();
    await expect(keys).toBeVisible();

    expect(await computed(keys, "border-top-color")).toBe("rgba(0, 0, 0, 0)");
    expect(await computed(keys, "padding-left")).toBe("0px");
    expect(await computed(keys, "font-size")).toBe("13px");
  }
);

appTest("the list header's icon buttons are 24pt boxes", async ({ app }) => {
  const toolbar = app.getByRole("toolbar", { name: "Page actions" });
  for (const name of ["Search", /^Sort (by|manually)/, "New page"]) {
    const box = (await toolbar.getByRole("button", { name }).boundingBox())!;
    expect(Math.round(box.width), String(name)).toBe(24);
    expect(Math.round(box.height), String(name)).toBe(24);
  }
});

appTest("the find field is the chip fill with no border", async ({ app }) => {
  await quickAdd(app, "Field check page");
  await app.locator("[data-page-list-item]").getByText("Field check page").click();
  await app.getByRole("textbox", { name: "Page content" }).click();
  await app.keyboard.press(mod("Mod+f"));
  const field = app.getByPlaceholder("Find…");
  await expect(field).toBeFocused();

  expect(await computed(field, "border-top-width")).toBe("0px");
  expect(await computed(field, "border-top-left-radius")).toBe("4px");
  expect(await computed(field, "background-color")).toBe("rgb(243, 242, 239)");
});

appTest(
  "the floating bars' icon buttons are the title bar's 24pt box, with the app's tooltip",
  async ({ app }) => {
    async function expectIconButton(button: Locator, name: string) {
      // Measured at rest, once the bar holding it has finished growing in.
      await button.evaluate((el) =>
        Promise.all(
          document
            .getAnimations()
            .filter((a) => (a.effect as KeyframeEffect | null)?.target?.contains(el))
            .map((a) => a.finished.catch(() => undefined))
        )
      );
      const box = (await button.boundingBox())!;
      expect(Math.round(box.width), name).toBe(24);
      expect(Math.round(box.height), name).toBe(24);
      expect(await computed(button, "border-top-left-radius"), name).toBe("6px");
      expect(await button.getAttribute("title"), name).toBeNull();
    }

    await quickAdd(app, "Bar check page");
    const editor = await openEditorForPage(app, "Bar check page");
    await app.keyboard.type("Visit Pikos");
    for (let i = 0; i < 5; i++) await app.keyboard.press("Shift+ArrowLeft");

    const format = app.getByRole("toolbar", { name: "Format" });
    for (const name of ["Bold", "Heading 1", "Link"]) {
      await expectIconButton(format.getByRole("button", { exact: true, name }), name);
    }

    await format.getByRole("button", { exact: true, name: "Link" }).click();
    await app.getByPlaceholder("Paste or type a URL…").fill("https://pikos.app");
    await app.keyboard.press("Enter");
    await editor.locator('a[href="https://pikos.app"]').click();
    for (const name of ["Open link", "Copy URL", "Edit link", "Remove link"]) {
      const button = app.getByRole("button", { exact: true, name });
      await expectIconButton(button, name);
    }
    await app.getByRole("button", { exact: true, name: "Edit link" }).hover();
    await expect(app.getByRole("tooltip")).toHaveText("Edit link");

    await editor.click();
    await app.keyboard.press(mod("Mod+f"));
    await app.getByPlaceholder("Find…").fill("Pikos");
    for (const name of ["Previous match", "Next match", "Close find"]) {
      await expectIconButton(app.getByRole("button", { exact: true, name }), name);
    }
    await app.getByRole("button", { exact: true, name: "Next match" }).hover();
    await expect(app.getByRole("tooltip")).toHaveText("Next match");
  }
);

function settingsOf(app: Page) {
  return app.getByRole("region", { name: "Settings" });
}

async function openSettings(app: Page, section: string) {
  await app.keyboard.press(mod("Mod+,"));
  await settingsOf(app).getByRole("button", { exact: true, name: section }).click();
  return settingsOf(app);
}

function cardOf(inside: Locator) {
  return inside.locator("xpath=ancestor::*[@data-settings-card][1]");
}

function bottomOf(box: { height: number; y: number }) {
  return box.y + box.height;
}

function rowOf(settings: Locator, label: string) {
  return settings.locator("[data-settings-row]").filter({ hasText: label });
}

/** The colour a card is drawn as: its translucent fill laid over the first opaque ground behind it. */
async function drawnBackground(locator: Locator): Promise<[number, number, number]> {
  return locator.evaluate((el) => {
    const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const channels = (css: string) => {
      if (css.startsWith("rgb")) return (css.match(/[\d.]+/g) ?? []).map(Number);

      // A Tailwind opacity step computes to oklab(), which only painting it turns into sRGB.
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = css;
      paint.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255];
    };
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
    return drawn as [number, number, number];
  });
}

function contrastRatio(a: readonly number[], b: readonly number[]): number {
  const luminance = (rgb: readonly number[]) => {
    const [r, g, b] = rgb.map((c) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

appTest(
  "a settings group is a 13/600 title over a white card on a darker window, rows split by inset hairlines",
  async ({ app }) => {
    const settings = await openSettings(app, "General");
    const title = settings.getByRole("heading", { level: 2, name: "Preferences" });
    const theme = rowOf(settings, "Theme");
    const folder = rowOf(settings, "Default folder for new pages");
    await expect(folder).toBeVisible();

    expect(await computed(title, "font-size")).toBe("13px");
    expect(await computed(title, "font-weight")).toBe("600");
    expect(await computed(title, "color")).toBe("rgb(22, 22, 19)");

    const card = cardOf(folder);
    expect(await computed(card, "background-color")).toBe("rgb(255, 255, 255)");
    expect(await computed(card, "box-shadow")).toContain("0px 0px 0px 0.5px");
    const ground = await drawnBackground(card.locator("xpath=.."));
    expect(ground).toEqual([248, 247, 245]);
    const nav = settings.getByRole("navigation", { name: "Settings sections" });
    expect(
      contrastRatio(await drawnBackground(nav), ground),
      "the nav reads as a sidebar, a shade off the window"
    ).toBeGreaterThanOrEqual(1.04);

    const line = (row: Locator) =>
      row.evaluate((el) => {
        const before = getComputedStyle(el, "::before");
        return { color: before.backgroundColor, content: before.content, left: before.left };
      });
    expect((await line(theme)).content, "the card's first row draws no line").toBe("none");
    expect(await line(folder)).toEqual({
      color: "rgba(22, 22, 19, 0.08)",
      content: '""',
      left: "14px",
    });
  }
);

appTest("the gap between settings cards is wider than a row's own padding", async ({ app }) => {
  const settings = await openSettings(app, "General");
  const folder = rowOf(settings, "Default folder for new pages");
  const feedback = settings
    .getByRole("heading", { level: 2, name: "Feedback" })
    .locator("xpath=..");
  await expect(folder).toBeVisible();

  const groupGap =
    (await feedback.boundingBox())!.y - bottomOf((await cardOf(folder).boundingBox())!);
  expect(groupGap).toBeGreaterThanOrEqual(20);
  expect(Math.round((await rowOf(settings, "Theme").boundingBox())!.height)).toBe(40);
});

appTest("Increase Contrast strengthens the lines between a card's rows", async ({ app }) => {
  await app.emulateMedia({ contrast: "more" });
  const settings = await openSettings(app, "General");
  const folder = rowOf(settings, "Default folder for new pages");
  await expect(folder).toBeVisible();
  expect(await folder.evaluate((el) => getComputedStyle(el, "::before").backgroundColor)).toBe(
    "rgba(22, 22, 19, 0.22)"
  );
});

appTest(
  "in dark Settings' raised controls are clearly lighter than the window",
  async ({ app }) => {
    const settings = await openSettings(app, "General");
    await settings.getByRole("button", { exact: true, name: "Dark" }).click();
    await expect(app.locator("html")).toHaveClass(/dark/);
    // Colours are read mid-cross-fade otherwise: the theme switch and the segment both transition.
    await expect(app.locator("html")).not.toHaveClass(/theme-transitioning/);
    await app.evaluate(() => {
      for (const animation of document.getAnimations()) animation.finish();
    });

    const checkNow = settings.getByRole("button", { name: "Check now" });
    const pressed = settings.getByRole("button", { exact: true, name: "Dark" });
    // Below about 1.5:1 a raised grey reads as the ground's own colour in dark.
    for (const control of [checkNow, pressed]) {
      const ground = await drawnBackground(control.locator("xpath=.."));
      expect(contrastRatio(await drawnBackground(control), ground)).toBeGreaterThanOrEqual(1.5);
    }

    const card = cardOf(checkNow);
    const nav = settings.getByRole("navigation", { name: "Settings sections" });
    expect(
      contrastRatio(await drawnBackground(card), await drawnBackground(nav)),
      "a card reads as a card, not more sidebar"
    ).toBeGreaterThanOrEqual(1.1);

    const reset = settings.getByRole("button", { exact: true, name: "Reset" });
    const resetInk = await reset.evaluate((el) =>
      (getComputedStyle(el).color.match(/[\d.]+/g) ?? []).map(Number)
    );
    expect(contrastRatio(resetInk, await drawnBackground(reset))).toBeGreaterThanOrEqual(4.5);
  }
);

appTest("a button in Settings is raised white on a hairline", async ({ app }) => {
  const settings = await openSettings(app, "General");
  const checkNow = settings.getByRole("button", { name: "Check now" });
  await expect(checkNow).toBeVisible();

  expect(await computed(checkNow, "background-color")).toBe("rgb(255, 255, 255)");
  expect(await computed(checkNow, "box-shadow")).toContain("0px 0px 0px 0.5px");
  expect(Math.round((await checkNow.boundingBox())!.height)).toBe(24);
});

appTest("a shortcut in Settings is its glyphs alone, with no cap", async ({ app }) => {
  const settings = await openSettings(app, "Shortcuts");
  const navigation = settings.getByRole("list", { name: "Navigation" });
  const keys = navigation.locator("kbd").first();
  await expect(keys).toBeVisible();

  expect(await computed(keys, "border-top-color")).toBe("rgba(0, 0, 0, 0)");
  expect(await computed(keys, "padding-left")).toBe("0px");
  expect(await computed(keys, "font-size")).toBe("13px");
  await expect(settings.getByRole("list", { name: "Pages" })).toContainText("New page");
  await expect(navigation).not.toContainText("New page");
});

appTest("settings reads as a 600 column centred in its pane", async ({ app }) => {
  await app.setViewportSize({ height: 900, width: 1440 });
  const settings = await openSettings(app, "Calendar");
  const title = settings.getByRole("heading", { level: 1, name: "Calendar" });
  await expect(title).toBeVisible();
  const column = title.locator("xpath=../..");
  const pane = column.locator("xpath=..");

  const columnBox = (await column.boundingBox())!;
  const paneBox = (await pane.boundingBox())!;
  expect(Math.round(columnBox.width)).toBe(600);
  const offCentre = columnBox.x + columnBox.width / 2 - (paneBox.x + paneBox.width / 2);
  expect(Math.abs(offCentre)).toBeLessThan(1);
});

appTest(
  "the danger zone is a plain group with one red word, and only the typed delete fills red",
  async ({ app }) => {
    const settings = await openSettings(app, "Your data");
    const danger = settings.getByRole("heading", { name: "Danger zone" });
    await centreInView(danger);
    expect(await computed(danger, "color")).toBe(
      await computed(settings.getByRole("heading", { name: "Export" }), "color")
    );

    const del = settings.getByRole("button", { exact: true, name: "Delete" });
    expect(await computed(del, "background-color")).toBe("rgb(255, 255, 255)");
    expect(await computed(del, "color")).toBe("rgb(185, 28, 28)");

    await del.click();
    const confirm = app.getByRole("alertdialog").getByRole("button", { name: "Delete all data" });
    await app.getByRole("alertdialog").getByRole("textbox").fill("delete");
    expect(await computed(confirm, "background-color")).toBe("rgb(220, 38, 38)");
    await app.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();

    await settings.getByRole("button", { exact: true, name: "General" }).click();
    const reset = settings.getByRole("button", { exact: true, name: "Reset" });
    await centreInView(reset);
    await reset.click();
    const confirmReset = app.getByRole("alertdialog").getByRole("button", { name: "Reset" });
    expect(await computed(confirmReset, "background-color")).toBe("rgb(17, 122, 96)");
    await app.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  }
);

appTest(
  "Trash's rows sit on the list's row box with no rule, and red marks only the destructive words",
  async ({ app }) => {
    await quickAdd(app, "Trash row check");
    const row = app.locator("[data-page-list-item]").filter({ hasText: "Trash row check" });
    await row.click({ button: "right" });
    await app.getByRole("menuitem", { name: "Delete" }).click();
    await app.getByRole("button", { exact: true, name: "Trash" }).click();

    const item = app.getByRole("list", { name: "Deleted pages" }).getByRole("listitem").first();
    await expect(item).toContainText("Trash row check");
    expect(await computed(item, "border-bottom-width")).toBe("0px");
    const box = item.locator("> div");
    expect(await computed(box, "border-top-left-radius")).toBe("8px");
    const title = item.getByText("Trash row check", { exact: true });
    expect(await computed(title, "font-size")).toBe("14px");
    expect(await computed(title, "font-weight")).toBe("500");

    const restore = app.getByRole("button", { name: "Restore Trash row check" });
    const emptyTrash = app.getByRole("button", { name: "Empty trash…" });
    const red = await computed(emptyTrash, "color");
    expect(await computed(restore, "color"), "the row's icons rest grey").not.toBe(red);
    const bordered = await computed(emptyTrash, "background-color");

    await app.getByRole("button", { name: "More actions for Trash row check" }).click();
    const restoreItem = app.getByRole("menuitem", { name: "Restore" });
    const deleteForever = app.getByRole("menuitem", { name: "Delete forever…" });
    expect(await computed(deleteForever, "color"), "the menu's destructive red").not.toBe(
      await computed(restoreItem, "color")
    );
    await app.keyboard.press("Escape");

    await emptyTrash.click();
    const confirm = app.getByRole("alertdialog").getByRole("button", { name: "Empty trash" });
    expect(await computed(confirm, "color")).toBe("rgb(255, 255, 255)");
    expect(
      await computed(confirm, "background-color"),
      "only the confirmation is filled red"
    ).not.toBe(bordered);
  }
);

appTest("an empty menu and an empty search say so in one 13pt tertiary line", async ({ app }) => {
  const tertiary = "rgb(102, 101, 97)";

  await quickAdd(app, "Empty line check");
  await openEditorForPage(app, "Empty line check");
  await app.keyboard.type("/zzzq");
  const slashLine = app.getByText("No blocks found");
  await expect(slashLine).toBeVisible();
  expect(await computed(slashLine, "font-size")).toBe("13px");
  expect(await computed(slashLine, "color")).toBe(tertiary);
  await app.keyboard.press("Escape");

  await app.keyboard.press(mod("Mod+k"));
  await app
    .getByRole("dialog")
    .getByPlaceholder("Search pages, or > for commands…")
    .fill("nothing matches this");
  const searchLine = app.getByRole("dialog").getByText("No pages found");
  await expect(searchLine).toBeVisible();
  expect(await computed(searchLine, "font-size")).toBe("13px");
  expect(await computed(searchLine, "color")).toBe(tertiary);
});

appTest("a list row's title keeps its descenders without growing its row", async ({ app }) => {
  await quickAdd(app, "Buy groceries today");
  const title = app.locator("[data-row-title]", { hasText: "Buy groceries" });
  await expect(title).toBeVisible();

  const measured = await title.evaluate((el: HTMLElement) => {
    const style = getComputedStyle(el);
    const size = parseFloat(style.fontSize);
    const descender = parseFloat(style.paddingBottom);
    const outer = el.offsetHeight + parseFloat(style.marginTop) + parseFloat(style.marginBottom);

    return { descender: descender / size, outer, size };
  });
  // The system font's descenders reach just under a fifth of its size below a line-height of 1.
  expect(measured.descender).toBeGreaterThanOrEqual(0.18);
  expect(measured.outer).toBeCloseTo(measured.size, 0);
});

const rgbOf = (css: string) => (css.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);

appTest("an empty page's prompt and a month's outer days are readable", async ({ app }) => {
  await quickAdd(app, "Contrast check");
  await openEditorForPage(app, "Contrast check");
  const prompt = app.locator(".editor-content p.is-editor-empty").first();
  const promptInk = await prompt.evaluate((el) => getComputedStyle(el, "::before").color);
  expect(contrastRatio(rgbOf(promptInk), await drawnBackground(prompt))).toBeGreaterThanOrEqual(
    4.5
  );

  await openCalendarMode(app);
  await app.keyboard.press("m");
  const month = app.getByRole("region", { name: "Month calendar" });
  await expect(month).toBeVisible();
  const numbers = month.getByRole("button", { name: /^Go to / });
  const inks = await numbers.evaluateAll((els) => els.map((el) => getComputedStyle(el).color));
  // A month holds its 10th in its second or third week, well inside the grid.
  const inner = inks[(await numbers.allTextContents()).indexOf("10")];
  const outer = inks.findIndex((ink) => ink !== inner);
  expect(outer, "every month shows a day outside it").toBeGreaterThanOrEqual(0);
  expect(inks[outer], "an ink of its own, not one thinned by opacity").toMatch(/^rgb\(/);
  expect(
    contrastRatio(rgbOf(inks[outer]!), await drawnBackground(numbers.nth(outer)))
  ).toBeGreaterThanOrEqual(4.5);
});

/**
 * The contrast of a field's placeholder as drawn. WebKit answers a computed style for
 * `::placeholder` with the field's own, so this reads pixels, at a size where strokes are solid.
 */
async function placeholderContrast(field: Locator): Promise<number> {
  await field.evaluate((el: HTMLElement) => {
    el.style.fontSize = "48px";
    el.style.height = "72px";
  });
  const png = (await field.screenshot({ animations: "disabled" })).toString("base64");
  const pixels = await field.evaluate(async (_, data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    // Inside the field's rounded corners.
    const inset = 8;
    const { data: rgba } = context.getImageData(
      inset,
      inset,
      image.width - inset * 2,
      image.height - inset * 2
    );
    const colours = new Set<string>();
    for (let i = 0; i < rgba.length; i += 4) colours.add(rgba.slice(i, i + 3).join());
    return [...colours].map((colour) => colour.split(",").map(Number));
  }, png);
  const ground = await drawnBackground(field);

  return Math.max(...pixels.map((pixel) => contrastRatio(pixel, ground)));
}

appTest("in dark a field's placeholder is readable on the fill it sits in", async ({ app }) => {
  await app.evaluate(() => localStorage.setItem("pikos-theme", "dark"));
  await app.evaluate(() => document.documentElement.classList.add("dark"));
  await quickAdd(app, "Placeholder check today at 10am");
  await openEditorForPage(app, "Placeholder check");

  const expectReadable = async (field: Locator) => {
    await expect(field).toBeVisible();
    const placeholder = (await field.getAttribute("placeholder"))!;
    expect(await placeholderContrast(field), placeholder).toBeGreaterThanOrEqual(4.5);
  };

  await app.getByRole("button", { name: "Folder: Inbox" }).click();
  await expectReadable(app.getByPlaceholder("Search or add a folder…"));
  await app.keyboard.press("Escape");

  await app.getByRole("button", { name: /^Scheduled: / }).click();
  const picker = app.getByRole("dialog", { name: "Schedule picker" });
  await expectReadable(picker.getByLabel("Type a date"));
  await picker.getByRole("button", { name: /custom/i }).click();
  await expectReadable(picker.getByPlaceholder("1h 30m"));
});

async function expectFadeUntilEnd(list: Locator) {
  await expect(list).toHaveCSS("mask-image", /gradient/);
  await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(list).toHaveCSS("mask-image", "none");
}

appTest("a list with more below its last row fades there until its end", async ({ app }) => {
  await quickAdd(app, "Fade check");
  await openEditorForPage(app, "Fade check");
  await app.keyboard.type("/");
  const slash = app.locator(".slash-menu-items");
  await expect(app.locator(".slash-menu"), "the menu keeps its own edge").toHaveCSS(
    "mask-image",
    "none"
  );
  await expectFadeUntilEnd(slash);
  await app.keyboard.type("quote");
  await expect(slash, "a list that fits has nothing to say").toHaveCSS("mask-image", "none");
  await app.keyboard.press("Escape");

  await app.keyboard.press(mod("Mod+k"));
  const search = app.getByPlaceholder("Search pages, or > for commands…");
  await search.fill(">");
  const commands = app.locator("[role=dialog] .overflow-y-auto");
  await expectFadeUntilEnd(commands);
});

appTest("a long title renamed in the list fades on the side it runs past", async ({ app }) => {
  await quickAdd(app, "Order the standing desk frame and the walnut top before the sale ends");
  const row = app.locator("[data-page-list-item]").filter({ hasText: "Order the standing desk" });
  await row.dblclick();
  const title = row.getByRole("textbox");
  await expect(title).toBeFocused();

  await app.keyboard.type("!");
  await expect(title).toHaveAttribute("data-more-left");
  await expect(title).not.toHaveAttribute("data-more-right");
  await expect(title).toHaveCSS("mask-image", /gradient/);

  await title.evaluate((el) => el.scrollTo({ left: 0 }));
  await expect(title).toHaveAttribute("data-more-right");
  await expect(title).not.toHaveAttribute("data-more-left");
});
