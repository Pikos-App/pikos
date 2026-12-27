import { readFileSync } from "node:fs";

import type { Locator, Page } from "@playwright/test";

import {
  test as appTest,
  bridgeCall,
  createFolder,
  expect,
  flushWrites,
  gutterLabel,
  hourLineY,
  mod,
  openCalendarMode,
  openEditorForPage,
  quickAdd,
  stamp,
} from "./fixtures";

appTest("every settings panel opens without an error", { tag: ["@SET-01"] }, async ({ app }) => {
  const errors: string[] = [];
  app.on("pageerror", (e) => errors.push(e.message));
  await app.getByRole("button", { exact: true, name: "Settings" }).click();

  const panels: [string, string][] = [
    ["General", "About"],
    ["Calendar", "Calendar"],
    ["Reminders", "Reminders"],
    ["Calendar accounts", "Calendar accounts"],
    ["Your data", "Your workspace"],
    ["Shortcuts", "Keyboard shortcuts"],
  ];
  for (const [tab, heading] of panels) {
    await appTest.step(`SET-01 ${tab} opens`, async () => {
      await app.getByRole("button", { exact: true, name: tab }).click();
      await expect(app.getByRole("heading", { exact: true, name: heading })).toBeVisible();
    });
  }

  expect(errors).toEqual([]);
});

function settingsOf(app: Page) {
  return app.getByRole("region", { name: "Settings" });
}

/** By Cmd+, since the sidebar's settings button folds away at large interface text. */
async function openSettings(app: Page, tab = "General") {
  await app.keyboard.press(mod("Mod+,"));
  await settingsOf(app).getByRole("button", { exact: true, name: tab }).click();
  return settingsOf(app);
}

/** A button-group setting: click the option and see it pressed. */
async function chooseIn(app: Page, setting: string, option: string) {
  const button = settingsOf(app)
    .getByRole("group", { name: setting })
    .getByRole("button", { exact: true, name: option });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
}

/** A picker setting: open it by its "Name: value" trigger and pick an option. */
async function pickIn(app: Page, setting: string, option: string) {
  await settingsOf(app)
    .getByRole("button", { name: new RegExp(`^${setting}:`) })
    .click();
  await app.getByRole("button", { exact: true, name: option }).click();
  await expect(
    settingsOf(app).getByRole("button", { name: `${setting}: ${option}` })
  ).toBeVisible();
}

/** By the list's switcher, since the sidebar folds away at large interface text. */
async function switchView(app: Page, view: RegExp) {
  await app.getByRole("button", { name: "Switch view" }).click();
  await app.getByRole("dialog").getByRole("button", { name: view }).click();
}

appTest(
  "every preference applies at once and survives a relaunch",
  { tag: ["@SET-02"] },
  async ({ app, storage }) => {
    appTest.skip(
      storage !== "bridge",
      "SET-02 reloads, and the mock keeps nothing across a reload"
    );
    await createFolder(app, "Errands");
    await quickAdd(app, "reading list");
    const editor = await openEditorForPage(app, "reading list");
    const row = app.locator("[data-page-list-item]").first();
    const html = app.locator("html");
    const calendar = app.getByRole("region", { name: "Week calendar" });
    const measure = {
      calendarLabelSize: async () => {
        await openCalendarMode(app);
        const size = await gutterLabel(app, 9).evaluate((el) => getComputedStyle(el).fontSize);
        await app.getByRole("button", { name: "Show page" }).click();
        return size;
      },
      columns: async () => {
        await openCalendarMode(app);
        const cells = calendar.getByLabel(/^All-day events,/);
        const out = {
          count: await cells.count(),
          first: (await cells.first().getAttribute("aria-label")) ?? "",
        };
        await app.getByRole("button", { name: "Show page" }).click();
        return out;
      },
      editorFont: () => editor.evaluate((el) => getComputedStyle(el).fontSize),
      editorWidth: async () => (await editor.boundingBox())?.width ?? 0,
      hourPitch: async () => {
        await openCalendarMode(app);
        const pitch = (await hourLineY(app, 10)) - (await hourLineY(app, 9));
        await app.getByRole("button", { name: "Show page" }).click();
        return pitch;
      },
      rowHeight: async () => (await row.boundingBox())?.height ?? 0,
      textScale: () =>
        app.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue("--ui-text-scale").trim()
        ),
    };
    const before = {
      calendarLabelSize: await measure.calendarLabelSize(),
      editorWidth: await measure.editorWidth(),
      hourPitch: await measure.hourPitch(),
      rowHeight: await measure.rowHeight(),
    };
    await openSettings(app);

    await appTest.step("SET-02 theme: Dark, Light and System each apply", async () => {
      await chooseIn(app, "Theme", "Dark");
      await expect(html).toHaveClass(/\bdark\b/);
      if (await app.evaluate(() => /Linux/.test(navigator.platform))) {
        await expect(
          settingsOf(app)
            .getByRole("group", { name: "Theme" })
            .getByRole("button", { exact: true, name: "System" })
        ).toHaveCount(0);
      } else {
        await app.emulateMedia({ colorScheme: "light" });
        await chooseIn(app, "Theme", "System");
        await expect(html).not.toHaveClass(/\bdark\b/);
        await app.emulateMedia({ colorScheme: "dark" });
        await expect(html).toHaveClass(/\bdark\b/);
      }
      await chooseIn(app, "Theme", "Light");
      await expect(html).not.toHaveClass(/\bdark\b/);
    });

    await appTest.step("SET-02 interface text size and density apply", async () => {
      await pickIn(app, "Interface text size", "130%");
      await expect.poll(measure.textScale).toBe("1.3");
      await chooseIn(app, "List density", "Spacious");
    });

    await appTest.step("SET-02 editor text size and line width apply", async () => {
      await pickIn(app, "Editor text size", "18");
      await chooseIn(app, "Editor line width", "Narrow");
    });

    await appTest.step(
      "SET-02 calendar text size, density, days and week start apply",
      async () => {
        await settingsOf(app).getByRole("button", { exact: true, name: "Calendar" }).click();
        await pickIn(app, "Calendar text size", "16");
        await pickIn(app, "Calendar density", "Roomy");
        await chooseIn(app, "Calendar days shown", "3");
        await chooseIn(app, "Week starts on", "Monday");
        await settingsOf(app).getByRole("button", { exact: true, name: "General" }).click();
      }
    );

    await appTest.step("SET-02 default folder applies", async () => {
      await settingsOf(app)
        .getByRole("button", { name: /^Default folder for new pages:/ })
        .click();
      await app.getByPlaceholder("Search folders…").fill("Errands");
      await app
        .getByRole("dialog")
        .filter({ has: app.getByPlaceholder("Search folders…") })
        .getByRole("button", { exact: true, name: "Errands" })
        .click();
      await expect(
        settingsOf(app).getByRole("button", { name: "Default folder for new pages: Errands" })
      ).toBeVisible();
      const picker = app
        .getByRole("dialog")
        .filter({ has: app.getByPlaceholder("Search folders…") });
      await app.keyboard.press("Escape");
      await expect(picker).toHaveCount(0);
      await app.keyboard.press("Escape");
      await expect(settingsOf(app)).toHaveCount(0);
    });

    const applied = {
      calendarLabelSize: await measure.calendarLabelSize(),
      columns: await measure.columns(),
      editorFont: await measure.editorFont(),
      editorWidth: await measure.editorWidth(),
      hourPitch: await measure.hourPitch(),
      rowHeight: await measure.rowHeight(),
    };

    await appTest.step("SET-02 each shows at once", async () => {
      expect(applied.calendarLabelSize).not.toBe(before.calendarLabelSize);
      expect(applied.columns.count).toBe(3);
      expect(applied.editorFont).toBe("18px");
      expect(applied.editorWidth).toBeLessThan(before.editorWidth);
      expect(applied.hourPitch).toBeGreaterThan(before.hourPitch);
      expect(applied.rowHeight).toBeGreaterThan(before.rowHeight);
      await switchView(app, /^Today/);
      await quickAdd(app, "sort the post");
      await switchView(app, /^Errands/);
      await expect(
        app.locator("[data-page-list-item]").filter({ hasText: "sort the post" })
      ).toBeVisible();
    });

    await appTest.step("SET-02 each survives a relaunch", async () => {
      await flushWrites(app);
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
      await expect(html).not.toHaveClass(/\bdark\b/);
      await expect.poll(measure.textScale).toBe("1.3");
      await openEditorForPage(app, "reading list");
      expect(await measure.editorFont()).toBe(applied.editorFont);
      expect(await measure.editorWidth()).toBe(applied.editorWidth);
      expect(await measure.rowHeight()).toBe(applied.rowHeight);
      expect(await measure.calendarLabelSize()).toBe(applied.calendarLabelSize);
      expect(await measure.hourPitch()).toBe(applied.hourPitch);
      const columns = await measure.columns();
      expect(columns.count).toBe(3);
      await openSettings(app);
      await expect(
        settingsOf(app).getByRole("button", { name: "Default folder for new pages: Errands" })
      ).toBeVisible();
      await settingsOf(app).getByRole("button", { exact: true, name: "Calendar" }).click();
      const weekStart = settingsOf(app).getByRole("group", { name: "Week starts on" });
      await expect(weekStart.getByRole("button", { name: "Monday" })).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      await expect(weekStart.getByRole("button", { name: "Sunday" })).toHaveAttribute(
        "aria-pressed",
        "false"
      );
    });
  }
);

appTest(
  "the shortcuts panel lists every group, no key does two things, and a sampling works",
  { tag: ["@SET-06"] },
  async ({ app }) => {
    const settings = await openSettings(app, "Shortcuts");
    const groups = [
      "Navigation",
      "Pages",
      "Page list",
      "Editor",
      "Quick Add",
      "Calendar",
      "Panels and app",
    ];

    await appTest.step("SET-06 every group is listed", async () => {
      for (const group of groups) {
        await expect(settings.getByRole("list", { name: group })).toBeVisible();
      }
    });

    await appTest.step("SET-06 the palette's own keys are listed", async () => {
      const navigation = settings.getByRole("list", { name: "Navigation" });
      await expect(navigation.getByText("Search pages", { exact: true })).toBeVisible();
      const panels = settings.getByRole("list", { name: "Panels and app" });
      await expect(panels.getByText("Run a command", { exact: true })).toBeVisible();
    });

    await appTest.step("SET-06 the calendar's keys are listed under Calendar", async () => {
      const calendar = settings.getByRole("list", { name: "Calendar" });
      for (const label of [
        "Previous week",
        "Next week",
        "Go to today",
        "Switch to day view",
        "Switch to week view",
        "Switch to month view",
      ]) {
        await expect(calendar.getByText(label, { exact: true })).toBeVisible();
      }
    });

    await appTest.step("SET-06 no key is bound to two things", async () => {
      const byCombo = new Map<string, string[]>();
      for (const item of await settings.getByRole("listitem").all()) {
        const [label, ...keys] = (await item.innerText())
          .split("\n")
          .map((t) => t.trim())
          .filter(Boolean);
        const combo = keys.join("+");
        byCombo.set(combo, [...(byCombo.get(combo) ?? []), label!]);
      }
      // The deliberate splits. Why is in scripts/check-shortcut-conflicts.mjs (ALLOWED_SHADOWING).
      const splits = [
        ["Link selected text", "Run a command"],
        ["Complete or reopen", "Open the selected photo"],
      ].map((labels) => labels.join());
      const doubled = [...byCombo].filter(
        ([, labels]) => labels.length > 1 && !splits.includes([...labels].sort().join())
      );
      expect(doubled).toEqual([]);
    });

    await appTest.step("SET-06 a sampling of them works", async () => {
      await app.keyboard.press("Escape");
      await expect(settings).not.toBeVisible();
      await app.keyboard.press(mod("Mod+n"));
      await expect(app.getByRole("dialog", { name: "Quick Add" })).toBeVisible();
      await app.keyboard.press("Escape");
      await app.keyboard.press(mod("Mod+\\"));
      await expect(app.getByRole("button", { name: "Show sidebar" })).toBeVisible();
      await app.keyboard.press(mod("Mod+\\"));
      await app.keyboard.press(mod("Mod+Shift+c"));
      await expect(app.getByRole("region", { name: "Week calendar" })).toBeVisible();
      await app.keyboard.press(mod("Mod+,"));
      await expect(settings).toBeVisible();
    });
  }
);

/** The version the app bundle ships with, which macOS shows for it. */
const BUNDLE_VERSION = (
  JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

appTest(
  "About shows the version, keeps the automatic update setting and links to the site",
  { tag: ["@SET-07"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "SET-07 relaunches, and the mock keeps nothing across one");
    const auto = settingsOf(app).getByRole("switch", { name: "Check for updates automatically" });
    const relaunch = async () => {
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
      await openSettings(app);
    };
    await openSettings(app);

    await appTest.step("SET-07 the version reads right", async () => {
      await expect(settingsOf(app).getByText(/^Version /)).toHaveText(
        `Version ${BUNDLE_VERSION} (dev)`
      );
    });

    await appTest.step(
      "SET-07 the automatic check turns off and on, and each persists",
      async () => {
        await expect(auto).toBeChecked();
        await auto.click();
        await expect(auto).not.toBeChecked();
        await relaunch();
        await expect(auto).not.toBeChecked();
        await auto.click();
        await expect(auto).toBeChecked();
        await relaunch();
        await expect(auto).toBeChecked();
      }
    );

    await appTest.step("SET-07 Website and Release notes open their pages", async () => {
      const opened = () =>
        app.evaluate(() =>
          (
            window as unknown as { __PIKOS_PLATFORM_CALLS__: { args: unknown[]; method: string }[] }
          ).__PIKOS_PLATFORM_CALLS__
            .filter((c) => c.method === "openExternal")
            .map((c) => c.args[0])
        );
      await settingsOf(app).getByRole("button", { exact: true, name: "Website" }).click();
      expect(await opened()).toEqual(["https://pikos.app"]);
      await settingsOf(app).getByRole("button", { exact: true, name: "Release notes" }).click();
      expect(await opened()).toEqual(["https://pikos.app", "https://pikos.app/release-notes"]);
    });
  }
);

// SET-10 stays manual: Help → Report a Bug builds its URL in the native menu, which the lane
// can't reach. This covers the Settings half, untagged because it can't claim the row.
appTest(
  "Copy email copies the address, and Report opens the bug page with version info",
  async ({ app }) => {
    const settings = await openSettings(app);

    await appTest.step("Copy email puts the address on the clipboard and says Copied", async () => {
      // Linux WebKit refuses a page reading the clipboard back, whatever the permission, so
      // the test records what the app writes to it instead.
      await app.evaluate(() => {
        const clipboard = globalThis.navigator.clipboard;
        const write = clipboard.writeText.bind(clipboard);
        clipboard.writeText = (text: string) => {
          (globalThis as { copied?: string }).copied = text;
          return write(text);
        };
      });
      await settings.getByRole("button", { name: "Copy email" }).click();
      await expect(settings.getByRole("button", { name: "Copied" })).toBeVisible();
      expect(await app.evaluate(() => (globalThis as { copied?: string }).copied)).toBe(
        "hello@pikos.app"
      );
    });

    await appTest.step("Report opens pikos.app/bugs with os and version", async () => {
      await settings.getByRole("button", { exact: true, name: "Report a bug" }).click();
      const opened = await app.evaluate(() =>
        (
          window as unknown as { __PIKOS_PLATFORM_CALLS__: { args: unknown[]; method: string }[] }
        ).__PIKOS_PLATFORM_CALLS__
          .filter((c) => c.method === "openExternal")
          .map((c) => String(c.args[0]))
      );
      expect(opened).toHaveLength(1);
      expect(opened[0]).toMatch(/^https:\/\/pikos\.app\/bugs\?os=\w+&version=\d+\.\d+\.\d+/);
    });
  }
);

appTest(
  "the Data panel counts this workspace and lights only the features in use",
  { tag: ["@SET-11"] },
  async ({ app }) => {
    const chip = (name: string, state: "in use" | "not used") =>
      settingsOf(app).getByRole("group", { name: `${name}: ${state}` });
    const card = (name: string) => settingsOf(app).getByRole("group", { exact: true, name });

    await appTest.step("SET-11 an empty workspace lights nothing", async () => {
      await openSettings(app, "Your data");
      for (const feature of [
        "Notes",
        "Tasks",
        "Scheduling",
        "Priorities",
        "Tags",
        "Repeat",
        "Focus",
      ]) {
        await expect(chip(feature, "not used")).toBeVisible();
      }
      await app.keyboard.press("Escape");
    });

    await createFolder(app, "Work");
    await quickAdd(app, "draft report #ledger !high today");
    await quickAdd(app, "file taxes");
    await quickAdd(app, "yoga every day");
    await openEditorForPage(app, "draft report");
    await app.keyboard.type("three little words");
    const taxes = app.locator("[data-page-list-item]").filter({ hasText: "file taxes" });
    await taxes.getByRole("checkbox", { name: /^Complete / }).click();
    await expect(taxes).toHaveCount(0);
    await flushWrites(app);

    await appTest.step(
      "SET-11 the figures read right, counting pages not schedule rows",
      async () => {
        await openSettings(app, "Your data");
        await expect(card("Pages")).toContainText("3");
        await expect(card("Words")).toContainText("3");
        await expect(card("Completed")).toContainText("1");
        await expect(card("Folders")).toContainText("1");
        await expect(card("Scheduled")).toContainText("2");
        await expect(card("Focus time")).toContainText(/^Focus time\s*0/);
      }
    );

    await appTest.step("SET-11 the chips light for what is in use and no more", async () => {
      for (const feature of ["Notes", "Tasks", "Scheduling", "Priorities", "Tags", "Repeat"]) {
        await expect(chip(feature, "in use")).toBeVisible();
      }
      await expect(chip("Focus", "not used")).toBeVisible();
      await expect(chip("Calendar accounts", "not used")).toBeVisible();
    });
  }
);

appTest(
  "the Focus panel's week bars show when the work was done, the newest reading This week",
  { tag: ["@SET-12"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "SET-12 writes past sessions the timer can't");
    await quickAdd(app, "deep work");
    const [page] = await bridgeCall<{ id: string }[]>(app, "list_pages");
    const session = async (daysAgo: number, minutes: number) => {
      const startedAt = await stamp(app, -daysAgo, "00:01");
      await bridgeCall(app, "create_focus_session", {
        durationS: minutes * 60,
        endedAt: startedAt,
        pageId: page?.id,
        startedAt,
      });
    };
    await session(0, 25);
    await session(21, 50);

    await openSettings(app, "Your data");
    const bars = settingsOf(app).locator('[title$="m"]');
    await expect(bars).toHaveCount(12);
    const titles = await bars.evaluateAll((els) => els.map((el) => el.getAttribute("title")));
    const heights = await bars.evaluateAll((els) => els.map((el) => el.clientHeight));

    expect(titles[11]).toBe("This week: 25m");
    expect(titles[8]).toMatch(/: 50m$/);
    expect(titles.filter((t) => !t?.endsWith(": 0m"))).toHaveLength(2);
    expect(heights[8]).toBe(2 * (heights[11] ?? 0));
  }
);

function overflows(target: Locator) {
  return target.evaluate(
    (el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight
  );
}

appTest(
  "at 200% interface text the date picker and the Undo notice grow with their text",
  { tag: ["@SET-14"] },
  async ({ app }) => {
    await app.setViewportSize({ height: 1200, width: 2600 });
    await app.evaluate(() => localStorage.setItem("pikos:interfaceTextScale", "2"));
    await app.reload();
    await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
    await quickAdd(app, "Call the plumber today");
    await openEditorForPage(app, "Call the plumber");

    await appTest.step("SET-14 the date picker's days hold their numbers", async () => {
      await app.getByRole("button", { name: /^Scheduled: / }).click();
      const picker = app.getByRole("dialog", { name: "Schedule picker" });
      await expect(picker).toBeVisible();
      const days = picker.getByRole("button", { name: /^\w+ \d+, \d{4}$/ });
      const lastDay = await days.last().boundingBox();
      const typedDate = await picker.getByLabel("Type a date").boundingBox();

      expect(await overflows(days.first().locator("span").first())).toBe(false);
      expect((lastDay?.y ?? Infinity) + (lastDay?.height ?? 0)).toBeLessThanOrEqual(
        typedDate?.y ?? 0
      );
      await app.keyboard.press("Escape");
    });

    await appTest.step(
      "SET-14 the Undo notice wraps its message rather than cutting it",
      async () => {
        const title =
          "Ask the landlord about the radiator in the back bedroom before winter sets in";
        await quickAdd(app, title);
        await app
          .locator("[data-page-list-item]")
          .filter({ hasText: title })
          .click({ button: "right" });
        await app.getByRole("menuitem", { name: "Delete" }).click();
        const notice = app.getByRole("alert", { name: /Ask the landlord/ });
        await expect(notice).toBeVisible();

        expect(await overflows(notice.getByText(/Ask the landlord/))).toBe(false);
      }
    );
  }
);

interface DrawnMark {
  ink: number;
  width: number;
}

/** Each icon and colour dot on screen: its width, and the share of its box its lines fill, which
 *  stays put as an icon grows and climbs when its lines close up. */
async function drawnMarks(
  app: Page,
  surface: Locator,
  reader: Page
): Promise<Map<string, DrawnMark>> {
  await app.mouse.move(0, 0);
  const shown = await surface.locator("svg.lucide:visible, .color-dot:visible").evaluateAll((els) =>
    els.flatMap((el) => {
      const { bottom, height, width, x, y } = el.getBoundingClientRect();
      const isCutOff = y < 0 || bottom > window.innerHeight;
      const isFadedOut = !el.checkVisibility({ opacityProperty: true });
      if (isCutOff || isFadedOut) return [];

      const label = el.closest("button, a")?.ariaLabel;
      return [{ box: { height, width, x, y }, name: [el.getAttribute("class"), label].join() }];
    })
  );
  const png = (await app.screenshot({ animations: "disabled" })).toString("base64");
  const inks = await reader.evaluate(
    async ({ boxes, data, pageWidth }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
      if (!context) throw new Error("no 2d context to read the icons with");
      context.drawImage(image, 0, 0);
      const ratio = image.width / pageWidth;
      return boxes.map(({ height, width, x, y }) => {
        const box = [x, y, width, height].map((n) => Math.round(n * ratio)) as [
          number,
          number,
          number,
          number,
        ];
        const greens = [...context.getImageData(...box).data].filter((_, i) => i % 4 === 1);
        const contrasts = greens.map((green) => Math.abs(green - (greens[0] ?? 0)));
        const strongest = Math.max(...contrasts, 1);
        return contrasts.reduce((sum, c) => sum + c / strongest, 0) / contrasts.length;
      });
    },
    { boxes: shown.map(({ box }) => box), data: png, pageWidth: app.viewportSize()?.width ?? 0 }
  );
  return new Map(shown.map(({ box, name }, i) => [name, { ink: inks[i] ?? 0, width: box.width }]));
}

for (const [size, scale] of [
  ["115%", 1.15],
  ["200%", 2],
] as const) {
  appTest(
    `every icon and folder dot grows with the interface text at ${size} and keeps its lines apart`,
    { tag: ["@SET-05:2"] },
    async ({ app }) => {
      await app.setViewportSize({ height: 1300, width: 2400 });
      await createFolder(app, "Garden");
      const reader = await app.context().newPage();
      await app.bringToFront();

      const atSize = async (interfaceText: string) => {
        await openSettings(app);
        await pickIn(app, "Interface text size", interfaceText);
        await expect(app.getByRole("button", { exact: true, name: "85%" })).toBeHidden();
        const settings = await drawnMarks(app, settingsOf(app), reader);
        await app.keyboard.press(mod("Mod+,"));
        await expect(settingsOf(app)).toBeHidden();

        return { settings, workspace: await drawnMarks(app, app.locator("body"), reader) };
      };
      const normal = await atSize("100%");
      const larger = await atSize(size);

      for (const surface of ["workspace", "settings"] as const) {
        await appTest.step(`SET-05 the ${surface} at ${size}`, () => {
          const pairs = [...normal[surface]].flatMap(([name, before]) => {
            const after = larger[surface].get(name);
            return after ? [{ after, before, name }] : [];
          });
          expect(pairs.length).toBeGreaterThan(5);
          for (const { after, before, name } of pairs) {
            expect.soft(after.width / before.width, `${name} grows`).toBeCloseTo(scale, 1);
            expect.soft(after.ink / before.ink, `${name} stays crisp`).toBeLessThan(1.25);
          }
        });
      }
    }
  );
}
