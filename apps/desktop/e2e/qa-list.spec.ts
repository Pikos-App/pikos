import { execFileSync } from "node:child_process";

import type { Locator, Page } from "@playwright/test";

import { pikosCli } from "./cli";
import { testNow } from "./clock";
import {
  answerMove,
  test as appTest,
  bridgeCall,
  centreInView,
  createFolder,
  dayFrom,
  expect,
  flushWrites,
  mod,
  openCalendarMode,
  quickAdd,
  ringDoorbell,
  seedSynced,
  sidebarCalendarRow,
  sidebarRow,
  stamp,
  typedDate,
} from "./fixtures";

/** Schedule a page by clicking a day in its date picker: Quick Add has no past dates. */
async function scheduleOnPickerDay(
  app: Page,
  title: string,
  offset: number,
  answer?: "This date" | "All dates"
) {
  const { picker: day } = await dayFrom(app, offset);
  await app.locator("[data-page-list-item]").filter({ hasText: title }).click();
  // The page open before it has a date button too.
  await expect(app.getByLabel("Page title")).toHaveText(title);
  await app.getByRole("button", { name: /^(Set schedule|Scheduled: )/ }).click();
  const dialog = app.getByRole("dialog", { name: "Schedule picker" });
  const cell = dialog.getByRole("button", { exact: true, name: day });
  if (!(await cell.isVisible()))
    await dialog.getByRole("button", { name: "Previous month" }).click();
  await cell.click();
  if (answer) await answerMove(app, answer);
  if (await dialog.isVisible()) await app.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
}

async function expandOverdue(app: Page) {
  const header = app.getByRole("button", { name: /^Overdue/ });
  if ((await header.getAttribute("aria-expanded")) !== "true") await header.click();
  await expect(header).toHaveAttribute("aria-expanded", "true");
  return header;
}

async function firstLines(app: Page) {
  return (await app.locator("[data-page-list-item]").allInnerTexts()).map(
    (t) => t.trim().split("\n")[0]!
  );
}

appTest(
  "a manual order set by dragging survives a relaunch",
  { tag: ["@LIST-08"] },
  async ({ app, storage }) => {
    appTest.skip(
      storage !== "bridge",
      "LIST-08 reloads, and the mock keeps nothing across a reload"
    );
    for (const title of ["alpha task", "bravo task", "charlie task"]) await quickAdd(app, title);
    const items = app.locator("[data-page-list-item]");
    let order: string[] = [];

    await appTest.step("LIST-08 a drag in Manual order moves the page", async () => {
      await app.getByRole("button", { name: /^Sort (by|manually)/ }).click();
      await app.getByRole("menuitemradio", { name: "Manual" }).click();
      await expect(app.getByRole("button", { name: "Sort manually" })).toBeVisible();
      await expect(items).toHaveCount(3);
      const before = (await items.allInnerTexts()).map((t) => t.trim().split("\n")[0]!);

      const source = await items.last().boundingBox();
      const target = await items.first().boundingBox();
      if (!source || !target) throw new Error("page rows have no boxes");
      await app.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
      await app.mouse.down();
      await app.mouse.move(source.x + source.width / 2 + 16, source.y + source.height / 2, {
        steps: 4,
      });
      await app.mouse.move(target.x + target.width / 2, target.y + 4, { steps: 10 });
      await app.mouse.up();

      await expect
        .poll(async () => (await items.first().innerText()).trim().split("\n")[0])
        .toBe(before[before.length - 1]);
      order = (await items.allInnerTexts()).map((t) => t.trim().split("\n")[0]!);
    });

    await appTest.step("LIST-08 after a relaunch the order sticks", async () => {
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
      await expect(items).toHaveCount(3);
      const after = (await items.allInnerTexts()).map((t) => t.trim().split("\n")[0]!);
      expect(after).toEqual(order);
    });
  }
);

appTest(
  "Space on a mixed selection completes the plain pages and advances the recurring one",
  { tag: ["@LIST-10"] },
  async ({ app }) => {
    await quickAdd(app, "plain one");
    await quickAdd(app, "plain two");
    await quickAdd(app, "standup every day");
    const list = app.locator("[data-page-list-item]");
    const standup = list.filter({ hasText: "standup" });
    const schedule = (day: string) => app.getByRole("button", { name: `Scheduled: ${day}` });

    await standup.click();
    await expect(schedule("Today")).toBeVisible();

    await appTest.step("LIST-10 Space completes every selected plain page", async () => {
      await app.locator("body").click({ position: { x: 0, y: 0 } });
      await app.keyboard.press(mod("Mod+a"));
      await expect(app.locator("[data-page-list-item][data-selected=true]")).toHaveCount(3);
      await app.keyboard.press("Space");

      await expect(list.filter({ hasText: "plain one" })).not.toBeVisible();
      await expect(list.filter({ hasText: "plain two" })).not.toBeVisible();
      await app.getByRole("button", { name: /^Completed/ }).click();
      for (const title of ["plain one", "plain two"]) {
        await expect(
          list.filter({ hasText: title }).getByRole("checkbox", { name: /^Reopen / })
        ).toBeVisible();
      }
    });

    await appTest.step("LIST-10 the recurring page advances exactly one occurrence", async () => {
      const head = standup.filter({
        has: app.getByRole("checkbox", { name: /^Complete / }),
      });
      await expect(head).toHaveCount(1);
      await head.click();
      await expect(schedule("Tomorrow")).toBeVisible();
    });
  }
);

appTest(
  "arrows move the selection and open the page, and Enter opens a focused row",
  { tag: ["@LIST-01:2"] },
  async ({ app }) => {
    for (const title of ["north page", "middle page", "south page"]) await quickAdd(app, title);
    const list = app.locator("[data-page-list-item]");
    const title = app.getByLabel("Page title");
    const order = await firstLines(app);

    await appTest.step(
      "LIST-01 Arrow Down and Up move the selection and open each page",
      async () => {
        await list.filter({ hasText: order[0]! }).click();
        await expect(title).toHaveText(order[0]!);
        await app.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await app.keyboard.press("ArrowDown");
        await expect(title).toHaveText(order[1]!);
        await expect(list.filter({ hasText: order[1]! })).toHaveAttribute("data-active", "true");
        await app.keyboard.press("ArrowUp");
        await expect(title).toHaveText(order[0]!);
      }
    );

    await appTest.step("LIST-01 Enter on a focused row opens it", async () => {
      await list.filter({ hasText: order[2]! }).focus();
      await expect(title).toHaveText(order[0]!);
      await app.keyboard.press("Enter");
      await expect(title).toHaveText(order[2]!);
    });
  }
);

appTest(
  "Upcoming groups today and the next six days, and leaves overdue pages to Today",
  { tag: ["@LIST-03"] },
  async ({ app }) => {
    const today = await dayFrom(app, 0);
    const inThree = await dayFrom(app, 3);
    const inSeven = await dayFrom(app, 7);
    await quickAdd(app, "late check-in @today at 11:58pm");
    await quickAdd(app, `design review ${await typedDate(app, 1)} at 9am`);
    await quickAdd(app, `quarter retro on ${inThree.monthDay}`);
    await quickAdd(app, `far review on ${inSeven.monthDay}`);
    await quickAdd(app, "missed invoice");
    await scheduleOnPickerDay(app, "missed invoice", -1);
    const list = app.getByRole("group", { name: "Upcoming" });
    const items = app.locator("[data-page-list-item]");

    await app.getByRole("button", { name: /^Upcoming/ }).click();

    await appTest.step("LIST-03 each of the next days has its own header", async () => {
      await expect(list.getByText(/^Today/)).toBeVisible();
      await expect(list.getByText(/^Tomorrow/)).toBeVisible();
      await expect(list.getByText(new RegExp(`^${inThree.header}`))).toBeVisible();
      await expect(items.filter({ hasText: "late check-in" })).toBeVisible();
      await expect(items.filter({ hasText: "design review" })).toBeVisible();
      await expect(items.filter({ hasText: "quarter retro" })).toBeVisible();
    });

    await appTest.step("LIST-03 a page a week out falls outside the window", async () => {
      await expect(items.filter({ hasText: "far review" })).toHaveCount(0);
      expect(today.header).not.toBe(inSeven.header);
    });

    await appTest.step("LIST-03 an overdue page is left to Today", async () => {
      await expect(items.filter({ hasText: "missed invoice" })).toHaveCount(0);
      await app.getByRole("button", { name: /^Today/ }).click();
      await expandOverdue(app);
      await expect(items.filter({ hasText: "missed invoice" })).toBeVisible();
    });
  }
);

appTest(
  "Today and Upcoming mark each filed page with its folder's colour on the date's line",
  { tag: ["@LIST-22"] },
  async ({ app }) => {
    await createFolder(app, "Bills");
    await quickAdd(app, "pay rent @today ~Bills");
    const items = app.locator("[data-page-list-item]");
    const rent = items.filter({ hasText: "pay rent" });
    const mark = rent.getByRole("img", { name: "In Bills" });

    await appTest.step("LIST-22 a folder's own list shows no mark", async () => {
      await expect(rent).toBeVisible();
      await expect(mark).toHaveCount(0);
    });

    await app.getByRole("button", { name: /^Today/ }).click();
    await quickAdd(app, "water the plants @today");

    for (const view of ["Today", "Upcoming"]) {
      await appTest.step(`LIST-22 ${view} marks the filed page beside its date`, async () => {
        await app.getByRole("button", { name: new RegExp(`^${view}`) }).click();
        await expect(mark).toBeVisible();
        const markBox = await mark.boundingBox();
        const dateBox = await rent.getByRole("button", { name: /^Date:/ }).boundingBox();
        if (!markBox || !dateBox) throw new Error("the row's date or mark has no box");
        const markMiddle = markBox.y + markBox.height / 2;
        expect(markMiddle).toBeGreaterThan(dateBox.y);
        expect(markMiddle).toBeLessThan(dateBox.y + dateBox.height);
        await expect(
          items.filter({ hasText: "water the plants" }).getByRole("img", { name: /^In / })
        ).toHaveCount(0);
      });
    }
  }
);

appTest(
  "Overdue holds only earlier days, and Move to today moves plain and repeating pages and names what it leaves",
  { tag: ["@LIST-04"] },
  async ({ app }) => {
    // Three pages dated through the picker take most of 30 seconds on a CI runner.
    appTest.slow();
    await seedSynced(app);
    await quickAdd(app, "call the landlord");
    await scheduleOnPickerDay(app, "call the landlord", -1);
    // On yesterday's weekday, so yesterday is one of its dates and today isn't: a head moved
    // off its rule snaps forward.
    await quickAdd(app, `water the plants every ${(await dayFrom(app, -1)).weekday}`);
    await scheduleOnPickerDay(app, "water the plants", -1, "All dates");
    // Two days behind, so it has a missed day and a date of its own today.
    await quickAdd(app, "stretch every day");
    await scheduleOnPickerDay(app, "stretch", -2, "All dates");
    await quickAdd(app, "early sync @today at 12:05am");
    const items = app.locator("[data-page-list-item]");
    await app.getByRole("button", { name: /^Today/ }).click();
    const overdue = await expandOverdue(app);

    await appTest.step(
      "LIST-04 Overdue and Scheduled are headings, with Move to today beside Overdue's, not in it",
      async () => {
        const overdueHeading = app.getByRole("heading", { level: 2, name: /^Overdue · \d+$/ });
        await expect(overdueHeading.getByRole("button", { name: /^Overdue/ })).toBeVisible();
        await expect(overdueHeading.getByRole("button", { name: "Move to today" })).toHaveCount(0);
        await expect(
          app.getByRole("heading", { level: 2, name: /^Scheduled · \d+$/ })
        ).toBeVisible();
      }
    );

    await appTest.step("LIST-04 Overdue holds the earlier days and not today's page", async () => {
      for (const title of ["call the landlord", "water the plants", "Budget sign-off"]) {
        await expect(items.filter({ hasText: title })).toBeVisible();
      }
      await overdue.click();
      await expect(overdue).toHaveAttribute("aria-expanded", "false");
      for (const title of ["call the landlord", "water the plants", "Budget sign-off"]) {
        await expect(items.filter({ hasText: title })).toHaveCount(0);
      }
      await expect(items.filter({ hasText: "early sync" })).toBeVisible();
      await overdue.click();
    });

    await appTest.step(
      "LIST-04 Move to today moves the plain page and brings each repeating page along once, and names the rest",
      async () => {
        await app.getByRole("button", { name: "Move to today" }).click();
        await expect(
          app.getByRole("alert", {
            name: /^Moved 3 pages to today, including 2 repeating pages\. Left \d+ pages? set by a synced calendar$/,
          })
        ).toBeVisible();
        for (const title of ["call the landlord", "water the plants", "stretch"]) {
          await expect(items.filter({ hasText: title })).toHaveCount(1);
        }
        await overdue.click();
        await expect(overdue).toHaveAttribute("aria-expanded", "false");
        await expect(items.filter({ hasText: "call the landlord" })).toBeVisible();
        await expect(items.filter({ hasText: "water the plants" })).toBeVisible();
        await expect(items.filter({ hasText: "stretch" })).toBeVisible();
        await expect(items.filter({ hasText: "Budget sign-off" })).toHaveCount(0);
      }
    );
  }
);

for (const scale of [1, 2]) {
  appTest(
    `at ${scale * 100}% interface text every sidebar row is one height with its label at one x`,
    { tag: ["@LIST-24:2"] },
    async ({ app }) => {
      // Wide enough that 200% text keeps the sidebar rather than folding it away.
      await app.setViewportSize({ height: 900, width: 2400 });
      if (scale !== 1) {
        await app.evaluate(
          (value) => localStorage.setItem("pikos:interfaceTextScale", String(value)),
          scale
        );
        await app.reload();
      }
      await seedSynced(app);
      await createFolder(app, "Errands");
      const sidebar = app.getByRole("group", { name: "Views and folders" });
      const labelX = async (row: Locator, name: string) => {
        const box = await row.getByText(name, { exact: true }).boundingBox();
        if (!box) throw new Error(`the sidebar's ${name} label has no box`);
        return Math.round(box.x);
      };

      const rowHeight = async (row: Locator) => {
        const box = await row.boundingBox();
        if (!box) throw new Error("a sidebar row has no box");
        return Math.round(box.height);
      };
      const todayRow = app.locator("#nav-today");
      const folderRow = sidebarRow(sidebar, "Errands");
      const calendarRow = sidebarCalendarRow(sidebar, "Personal");

      const today = await labelX(todayRow, "Today");
      const folder = await labelX(folderRow, "Errands");
      const calendar = await labelX(calendarRow, "Personal");
      const trash = await labelX(app.locator("#nav-trash"), "Trash");
      const settings = await labelX(
        app.getByRole("button", { exact: true, name: "Settings" }),
        "Settings"
      );

      expect({ calendar, folder, settings, trash }).toEqual({
        calendar: today,
        folder: today,
        settings: today,
        trash: today,
      });
      const todayHeight = await rowHeight(todayRow);
      expect({
        calendar: await rowHeight(calendarRow),
        folder: await rowHeight(folderRow),
      }).toEqual({ calendar: todayHeight, folder: todayHeight });
      await expect(sidebar.getByText("Folders", { exact: true })).toHaveCSS(
        "text-transform",
        "none"
      );
    }
  );
}

appTest(
  "each list opens with its view title, Today's dated, and the header names the view once it scrolls away",
  { tag: ["@LIST-25:2"] },
  async ({ app }) => {
    await app.setViewportSize({ height: 600, width: 1440 });
    await seedSynced(app);
    await createFolder(app, "Errands");
    const sidebar = app.getByRole("group", { name: "Views and folders" });
    const title = (name: string) => app.getByRole("heading", { exact: true, level: 1, name });
    const header = app.getByRole("toolbar", { name: "Page actions" }).locator("..");

    await appTest.step("LIST-25 Today's title has the date under it", async () => {
      await app.getByRole("button", { name: /^Today/ }).click();
      await expect(title("Today")).toBeVisible();
      const longDate = await app.evaluate(() =>
        new Date().toLocaleDateString(undefined, {
          day: "numeric",
          month: "long",
          weekday: "long",
        })
      );
      await expect(app.getByText(longDate, { exact: true })).toBeVisible();
    });

    await appTest.step("LIST-25 Inbox, a folder, a calendar and Trash open titled", async () => {
      await app.getByRole("button", { name: /^Inbox/ }).click();
      await expect(title("Inbox")).toBeVisible();
      await expect(header).not.toContainText("Inbox");
      await sidebarRow(sidebar, "Errands").click();
      await expect(title("Errands")).toBeVisible();
      await sidebarCalendarRow(sidebar, "Personal").click();
      await expect(title("Personal")).toBeVisible();
      await app.locator("#nav-trash").click();
      await expect(title("Trash")).toBeVisible();
    });

    await appTest.step("LIST-25 a scrolled list names its view in the header", async () => {
      await app.getByRole("button", { name: /^Inbox/ }).click();
      for (let n = 1; n <= 12; n++) await quickAdd(app, `inbox page ${n}`);
      const list = app.getByRole("group", { exact: true, name: "Inbox" });
      await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
      await expect(title("Inbox")).not.toBeInViewport();
      await expect(header).toContainText("Inbox");
      await list.evaluate((el) => el.scrollTo({ top: 0 }));
      await expect(header).not.toContainText("Inbox");
    });
  }
);

appTest(
  "at 200% interface text a list's title and its header's actions both fit",
  { tag: ["@LIST-25:2"] },
  async ({ app }) => {
    // Wide enough that 200% text keeps the list beside the page rather than folding it away.
    await app.setViewportSize({ height: 900, width: 2000 });
    await app.evaluate(() => localStorage.setItem("pikos:interfaceTextScale", "2"));
    await app.reload();
    const list = app.getByRole("group", { exact: true, name: "Inbox" });
    const listBox = await list.boundingBox();
    const titleBox = await app
      .getByRole("heading", { exact: true, level: 1, name: "Inbox" })
      .boundingBox();
    if (!listBox || !titleBox) throw new Error("the list or its title has no box");

    expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(listBox.x + listBox.width);
    for (const name of ["Search", "New page"]) {
      await expect(
        app.getByRole("toolbar", { name: "Page actions" }).getByRole("button", { name })
      ).toBeInViewport({ ratio: 1 });
    }
  }
);

appTest(
  "list rows are rounded tiles inset from the pane with no rules, selected by a tint alone",
  { tag: ["@LIST-26"] },
  async ({ app }) => {
    await quickAdd(app, "first tile");
    await quickAdd(app, "second tile");
    const list = app.getByRole("group", { exact: true, name: "Inbox" });
    const first = app.locator("[data-page-list-item]").filter({ hasText: "first tile" });
    const second = app.locator("[data-page-list-item]").filter({ hasText: "second tile" });
    const background = (row: Locator) => row.evaluate((el) => getComputedStyle(el).backgroundColor);

    await appTest.step("LIST-26 no rule or bar, and each row is inset with a gap", async () => {
      await first.click();
      for (const row of [first, second]) {
        await expect(row).toHaveCSS("border-bottom-width", "0px");
        await expect(row).toHaveCSS("border-left-width", "0px");
        await expect(row).toHaveCSS("border-radius", "8px");
      }
      const listBox = await list.boundingBox();
      const boxes = await Promise.all([first.boundingBox(), second.boundingBox()]);
      if (!listBox || !boxes[0] || !boxes[1]) throw new Error("the list or a row has no box");
      const [top, bottom] = [...boxes].sort((a, b) => a!.y - b!.y);

      expect(Math.round(top!.x - listBox.x)).toBe(8);
      expect(Math.round(bottom!.y - (top!.y + top!.height))).toBe(2);
    });

    await appTest.step(
      "LIST-26 a multi-selected row has a lighter tint than the active one",
      async () => {
        await second.click({ modifiers: ["ControlOrMeta"] });
        await expect(second).toHaveAttribute("data-selected", "true");
        const tints = [await background(first), await background(second)];

        expect(tints).not.toContain("rgba(0, 0, 0, 0)");
        expect(tints[0]).not.toBe(tints[1]);
      }
    );

    await appTest.step("LIST-26 the selection turns grey in a background window", async () => {
      const focused = await background(second);
      await app.evaluate(() => document.documentElement.setAttribute("data-window-inactive", ""));
      await expect.poll(() => background(second)).not.toBe(focused);
    });
  }
);

appTest(
  "a list's section headers are lines of text with no band, and Move to today is a teal link",
  { tag: ["@LIST-27"] },
  async ({ app }) => {
    await quickAdd(app, "call the landlord");
    await scheduleOnPickerDay(app, "call the landlord", -1);
    await quickAdd(app, "water the plants today");
    await app.getByRole("button", { name: /^Today/ }).click();
    const overdue = app.getByRole("heading", { level: 2, name: /^Overdue · \d+$/ });
    const today = app.getByRole("heading", { level: 2, name: /^Scheduled · \d+$/ });
    const band = (heading: Locator) =>
      heading.locator("xpath=..").evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          background: style.backgroundColor,
          bottom: style.borderBottomWidth,
          top: style.borderTopWidth,
        };
      });

    await appTest.step("LIST-27 no rule or fill around Overdue or Scheduled", async () => {
      const none = { background: "rgba(0, 0, 0, 0)", bottom: "0px", top: "0px" };

      expect(await band(overdue)).toEqual(none);
      await expect(today).toHaveCSS("border-bottom-width", "0px");
      await expect(today).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    });

    await appTest.step("LIST-27 a header is 26pt of text with 10pt above it", async () => {
      const box = await today.boundingBox();
      if (!box) throw new Error("the Today heading has no box");

      expect(Math.round(box.height)).toBe(36);
    });

    await appTest.step("LIST-27 Overdue, which folds, starts at Scheduled's x", async () => {
      const labelLeft = (heading: Locator) =>
        heading.evaluate((el) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let text = walker.nextNode();
          while (text && !text.textContent?.trim()) text = walker.nextNode();
          if (!text) throw new Error("the heading has no text");
          const range = document.createRange();
          range.selectNodeContents(text);
          return range.getBoundingClientRect().left;
        });

      expect(Math.abs((await labelLeft(overdue)) - (await labelLeft(today)))).toBeLessThan(1);
    });

    await appTest.step("LIST-27 Move to today reads in the action colour", async () => {
      const move = app.getByRole("button", { name: "Move to today" });
      const actionColour = await app.evaluate(() => {
        const probe = document.createElement("span");
        probe.className = "text-action";
        document.body.append(probe);
        const colour = getComputedStyle(probe).color;
        probe.remove();
        return colour;
      });

      await expect(move).toHaveCSS("color", actionColour);
    });
  }
);

appTest(
  "folders are created, renamed, recolored, reordered, deleted and jumped to by position",
  { tag: ["@LIST-06"] },
  async ({ app }) => {
    const sidebar = app.getByRole("group", { name: "Views and folders" });
    const folder = (name: string) => sidebarRow(sidebar, name);
    const folderRows = sidebar.getByRole("button").filter({ has: app.getByTestId("folder-color") });
    const folderOrder = async () => {
      const names: string[] = [];
      for (const row of await folderRows.all())
        names.push((await row.getAttribute("aria-label")) ?? "");
      return names;
    };

    await appTest.step("LIST-06 a folder being named reads Untitled over its list", async () => {
      await app
        .getByRole("toolbar", { name: "Folder actions" })
        .getByRole("button", { name: "New folder" })
        .click();
      await expect(sidebar.getByRole("textbox")).toBeFocused();
      await expect(app.getByRole("group", { name: "Untitled" })).toBeVisible();
      await app.keyboard.type("Errands");
      await app.keyboard.press("Enter");
    });

    await appTest.step("LIST-06 a folder is created inline", async () => {
      await expect(folder("Errands")).toHaveAttribute("aria-current", "true");
    });

    await appTest.step("LIST-06 it is renamed from its menu", async () => {
      await folder("Errands").click({ button: "right" });
      await app.getByRole("menuitem", { name: "Rename" }).click();
      await expect(sidebar.getByRole("textbox")).toBeFocused();
      await app.keyboard.press(mod("Mod+a"));
      await app.keyboard.type("Chores");
      await app.keyboard.press("Enter");
      await expect(folder("Chores")).toBeVisible();
      await expect(folder("Errands")).toHaveCount(0);
    });

    await appTest.step("LIST-06 it is recolored from its menu", async () => {
      await folder("Chores").click({ button: "right" });
      await app.getByRole("menuitem", { name: "Color" }).hover();
      await app.getByRole("menuitemradio", { name: "Red" }).click();
      await expect(folder("Chores").getByTestId("folder-color")).toHaveCSS(
        "background-color",
        "rgb(217, 87, 122)"
      );

      await folder("Chores").click({ button: "right" });
      await app.getByRole("menuitem", { name: "Color" }).hover();
      await expect(app.getByRole("menuitemradio", { checked: true })).toHaveAccessibleName("Red");
      await app.keyboard.press("Escape");
      await app.keyboard.press("Escape");
    });

    await createFolder(app, "Admin");
    await createFolder(app, "Garden");

    await appTest.step("LIST-06 a drag reorders the folders", async () => {
      const before = await folderOrder();
      const from = await folder(before[2]!).boundingBox();
      const to = await folder(before[0]!).boundingBox();
      if (!from || !to) throw new Error("folder rows have no boxes");
      await app.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await app.mouse.down();
      await app.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 16, { steps: 4 });
      await app.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
      await app.mouse.up();
      await expect.poll(folderOrder).not.toEqual(before);
      expect([...(await folderOrder())].sort()).toEqual([...before].sort());
    });

    await appTest.step("LIST-06 Cmd+1 to Cmd+3 jump to the folder in that position", async () => {
      const order = await folderOrder();
      await app.getByRole("button", { name: /^Inbox/ }).click();
      for (const [i, name] of order.entries()) {
        await app.keyboard.press(mod(`Mod+${i + 1}`));
        await expect(folder(name)).toHaveAttribute("aria-current", "true");
      }
    });

    await appTest.step(
      "LIST-06 deleting a folder names its page count outside the quotes",
      async () => {
        await folder("Chores").click();
        await quickAdd(app, "buy bulbs");
        await quickAdd(app, "fix the gate");
        await folder("Chores").click({ button: "right" });
        await app.getByRole("menuitem", { name: "Delete" }).click();
        await expect(
          app.getByRole("alert", { name: "Deleted “Chores” and its 2 pages" })
        ).toBeVisible();
        await expect(folder("Chores")).toHaveCount(0);
      }
    );
  }
);

appTest(
  "the sort menu reorders each view on its own, survives relaunch, and is absent on date views",
  { tag: ["@LIST-07:3"] },
  async ({ app, storage }) => {
    appTest.skip(
      storage !== "bridge",
      "LIST-07 reloads, and the mock keeps nothing across a reload"
    );
    const sortChip = app.getByRole("button", { name: /^Sort (by|manually)/ });
    async function sortBy(mode: "Date" | "Title" | "Priority" | "Manual") {
      await sortChip.click();
      await app.getByRole("menuitemradio", { name: mode }).click();
      await expect(
        app.getByRole("button", {
          name: mode === "Manual" ? "Sort manually" : `Sort by ${mode.toLowerCase()}`,
        })
      ).toBeVisible();
    }

    await quickAdd(app, "charlie idea !low");
    await quickAdd(app, "alpha idea !1");
    await quickAdd(app, `bravo idea ${await typedDate(app, 1)}`);
    await createFolder(app, "Work");
    await quickAdd(app, "zulu task !low");
    await quickAdd(app, "yankee task !1");
    const inbox = app.getByRole("button", { name: /^Inbox/ });
    const work = sidebarRow(app.getByRole("group", { name: "Views and folders" }), "Work");

    await appTest.step("LIST-07 Title, Priority and Date each reorder the list", async () => {
      await inbox.click();
      await sortBy("Title");
      expect(await firstLines(app)).toEqual(["alpha idea", "bravo idea", "charlie idea"]);
      await sortBy("Priority");
      expect((await firstLines(app))[0]).toBe("alpha idea");
      await sortBy("Date");
      expect((await firstLines(app))[0]).toBe("bravo idea");
      await sortBy("Title");
    });

    await appTest.step("LIST-07 each view keeps its own choice", async () => {
      await work.click();
      await expect(app.getByRole("button", { name: "Sort manually" })).toBeVisible();
      await sortBy("Priority");
      expect(await firstLines(app)).toEqual(["yankee task", "zulu task"]);
      await inbox.click();
      await expect(app.getByRole("button", { name: "Sort by title" })).toBeVisible();
    });

    await appTest.step("LIST-07 both choices survive a relaunch", async () => {
      await flushWrites(app);
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
      await inbox.click();
      await expect(app.getByRole("button", { name: "Sort by title" })).toBeVisible();
      expect(await firstLines(app)).toEqual(["alpha idea", "bravo idea", "charlie idea"]);
      await work.click();
      await expect(app.getByRole("button", { name: "Sort by priority" })).toBeVisible();
    });

    await appTest.step("LIST-07 Today and Upcoming have no sort menu", async () => {
      await app.getByRole("button", { name: /^Today/ }).click();
      await expect(sortChip).toHaveCount(0);
      await app.getByRole("button", { name: /^Upcoming/ }).click();
      await expect(sortChip).toHaveCount(0);
    });
  }
);

appTest(
  "Completed collapses on every view change, and loads more on request",
  { tag: ["@LIST-11:2"] },
  async ({ app, storage }) => {
    appTest.skip(
      storage !== "bridge",
      "LIST-11 reloads, and the mock keeps nothing across a reload"
    );
    // One more than a batch, completed before the relaunch, so the batch can't hold them all.
    for (let i = 1; i <= 21; i++) await quickAdd(app, `done item ${i}`);
    await app.locator("body").click({ position: { x: 0, y: 0 } });
    await app.keyboard.press(mod("Mod+a"));
    await app.keyboard.press("Space");
    await expect(app.locator("[data-page-list-item]")).toHaveCount(0);
    await flushWrites(app);
    await app.reload();
    await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();

    const completed = app.getByRole("button", { exact: true, name: "Completed" });
    const showMore = app.getByRole("button", { name: "Show more completed" });

    await appTest.step("LIST-11 expanding loads completed pages", async () => {
      await completed.click();
      await expect(completed).toHaveAttribute("aria-expanded", "true");
      await expect(app.locator("[data-page-list-item]").first()).toContainText("done item");
    });

    await appTest.step("LIST-11 a completed page's title takes the faintest text ink", async () => {
      const title = app
        .locator("[data-page-list-item]")
        .first()
        .getByText(/^done item/);
      const tertiaryInk = await title.evaluate((el) => {
        const probe = document.createElement("span");
        probe.style.color = "var(--text-tertiary)";
        el.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      });

      await expect(title).toHaveCSS("color", tertiaryInk);
    });

    await appTest.step("LIST-11 Show more completed loads the rest", async () => {
      await centreInView(showMore);
      await showMore.click();
      await expect(showMore).toHaveCount(0);
    });

    await appTest.step("LIST-11 it is collapsed again after a view change", async () => {
      await app.getByRole("button", { name: /^Today/ }).click();
      await app.getByRole("button", { name: /^Inbox/ }).click();
      await expect(completed).toHaveAttribute("aria-expanded", "false");
      await expect(app.locator("[data-page-list-item]")).toHaveCount(0);
    });

    await appTest.step("LIST-11 an empty folder has no Completed row", async () => {
      await createFolder(app, "Nothing yet");
      await expect(app.getByText("No pages in this folder")).toBeVisible();
      await expect(completed).toHaveCount(0);

      await app.getByRole("button", { name: /^Inbox/ }).click();
      await expect(completed).toBeVisible();
    });
  }
);

appTest(
  "a page's menu puts Complete, Today and Tomorrow first, clears a date, and counts a selection",
  { tag: ["@LIST-12:3"] },
  async ({ app }) => {
    await quickAdd(app, `dated page ${await typedDate(app, 1)}`);
    await quickAdd(app, "other page");
    const items = app.locator("[data-page-list-item]");
    const dated = items.filter({ hasText: "dated page" });
    const other = items.filter({ hasText: "other page" });
    const when = app.getByRole("menuitem", { exact: true, name: "When…" });
    const picker = app.getByRole("dialog", { name: "Schedule picker" });
    const noDate = picker.getByRole("button", { exact: true, name: "No date" });

    await appTest.step("LIST-12 one scheduled page offers the phone's menu", async () => {
      await dated.click({ button: "right" });
      const names = ["Complete", "Today", "Tomorrow", "Priority", "When…", "Move to folder"];
      for (const name of [...names, "Repeat", "Rename", "Delete"]) {
        await expect(app.getByRole("menuitem", { exact: true, name })).toBeVisible();
      }
    });

    await appTest.step(
      "LIST-12 When… opens the picker, whose No date clears the date",
      async () => {
        await when.click();
        await noDate.click();
        await expect(picker).not.toBeVisible();
        await dated.click({ button: "right" });
        await when.click();
        await expect(picker).toBeVisible();
        await expect(noDate).toHaveCount(0);
        await app.keyboard.press("Escape");
      }
    );

    await appTest.step("LIST-12 Tomorrow moves an undated page to tomorrow", async () => {
      await other.click({ button: "right" });
      await app.getByRole("menuitem", { exact: true, name: "Tomorrow" }).click();
      const { monthDay } = await dayFrom(app, 1);
      await expect(other.getByRole("button", { name: `Date: ${monthDay}` })).toBeVisible();
    });

    await appTest.step("LIST-12 with two selected it reads and does Delete 2 pages", async () => {
      await dated.click();
      await other.click({ modifiers: ["ControlOrMeta"] });
      await expect(app.locator("[data-page-list-item][data-selected=true]")).toHaveCount(2);
      await dated.click({ button: "right" });
      const deleteBoth = app.getByRole("menuitem", { exact: true, name: "Delete 2 pages" });
      await expect(deleteBoth).toBeVisible();
      await expect(app.getByRole("menuitem", { name: "Rename" })).toHaveCount(0);
      await deleteBoth.click();
      await expect(items).toHaveCount(0);
    });
  }
);

appTest(
  "a selection's menu Complete finishes its open pages and leaves a done one done",
  { tag: ["@LIST-12:3"] },
  async ({ app }) => {
    await quickAdd(app, "first open");
    await quickAdd(app, "second open");
    await quickAdd(app, "already done");
    const list = app.locator("[data-page-list-item]");
    const done = list.filter({ hasText: "already done" });
    await done.getByRole("checkbox", { name: /^Complete / }).click();
    await app.getByRole("button", { name: /^Completed/ }).click();

    await appTest.step("LIST-12 with three selected, Complete finishes the open two", async () => {
      await list.filter({ hasText: "first open" }).click();
      await list.filter({ hasText: "second open" }).click({ modifiers: ["ControlOrMeta"] });
      await done.click({ modifiers: ["ControlOrMeta"] });
      await expect(app.locator("[data-page-list-item][data-selected=true]")).toHaveCount(3);
      await done.click({ button: "right" });
      await app.getByRole("menuitem", { exact: true, name: "Complete" }).click();

      for (const title of ["first open", "second open", "already done"]) {
        await expect(
          list.filter({ hasText: title }).getByRole("checkbox", { name: /^Reopen / })
        ).toBeVisible();
      }
    });
  }
);

appTest(
  "the row menu's folder move, No date and a selection's Complete each offer Undo",
  { tag: ["@LIST-23:3"] },
  async ({ app }) => {
    await createFolder(app, "Work");
    await app.getByRole("button", { name: /^Inbox/ }).click();
    await quickAdd(app, "filed page");
    await quickAdd(app, `dated page ${await typedDate(app, 1)}`);
    const list = app.locator("[data-page-list-item]");
    const filed = list.filter({ hasText: "filed page" });
    const dated = list.filter({ hasText: "dated page" });
    const undoOn = (name: string) =>
      app.getByRole("alert", { name }).getByRole("button", { name: "Undo" });

    await appTest.step("LIST-23 Undo puts a page moved to a folder back in the Inbox", async () => {
      await filed.click({ button: "right" });
      await app.getByRole("menuitem", { name: "Move to folder" }).click();
      await app.getByRole("menuitemradio", { name: /Work/ }).click();
      await expect(filed).toHaveCount(0);
      await undoOn("Moved to Work").click();
      await expect(filed).toHaveCount(1);
    });

    await appTest.step("LIST-23 Undo gives a cleared date back", async () => {
      const { monthDay } = await dayFrom(app, 1);
      const date = dated.getByRole("button", { name: `Date: ${monthDay}` });
      await expect(date).toBeVisible();
      await dated.click({ button: "right" });
      await app.getByRole("menuitem", { exact: true, name: "When…" }).click();
      await app
        .getByRole("dialog", { name: "Schedule picker" })
        .getByRole("button", { exact: true, name: "No date" })
        .click();
      await expect(date).toHaveCount(0);
      await undoOn("“dated page” no longer has a date").click();
      await expect(date).toBeVisible();
    });

    await appTest.step(
      "LIST-23 Undo reopens the pages a selection's Complete finished",
      async () => {
        await filed.click();
        await dated.click({ modifiers: ["ControlOrMeta"] });
        await filed.click({ button: "right" });
        await app.getByRole("menuitem", { exact: true, name: "Complete" }).click();
        await expect(list.getByRole("checkbox", { name: /^Complete / })).toHaveCount(0);
        await undoOn("Completed 2 pages").click();
        await expect(list.getByRole("checkbox", { name: /^Complete / })).toHaveCount(2);
      }
    );
  }
);

appTest("a page ticked by its box offers Undo, and Cmd+Z takes the tick back", async ({ app }) => {
  await quickAdd(app, "Dinner with Sam");

  await app.getByRole("checkbox", { name: "Complete Dinner with Sam" }).click();
  await expect(app.getByRole("checkbox", { name: "Complete Dinner with Sam" })).toHaveCount(0);
  await expect(app.getByRole("alert", { name: "Completed 1 page" })).toBeVisible();

  await app.keyboard.press(mod("Mod+z"));
  await expect(app.getByRole("checkbox", { name: "Complete Dinner with Sam" })).toBeVisible();
  await expect(app.getByRole("alert", { name: "Completed 1 page" })).toHaveCount(0);
});

appTest(
  "a repeating page ticked by its box says when it's back, and Undo brings today's back",
  async ({ app }) => {
    await app.getByRole("button", { name: /^Today/ }).click();
    await quickAdd(app, "water plants every day");
    const tick = app.getByRole("checkbox", { name: "Complete water plants" });

    await tick.click();
    await expect(tick).toHaveCount(0);
    const notice = app.getByRole("alert", { name: "Back tomorrow" });
    await notice.getByRole("button", { name: "Undo" }).click();

    await expect(tick).toBeVisible();
    await app.getByRole("button", { exact: true, name: "Completed" }).click();
    await expect(app.getByRole("checkbox", { name: "Reopen water plants" })).toHaveCount(0);
  }
);

appTest(
  "the menu bar's Page items act on the open page, or on the selection when there is one",
  { tag: ["@WIN-13:4"] },
  async ({ app }) => {
    await quickAdd(app, "open page");
    await quickAdd(app, "second page");
    const list = app.locator("[data-page-list-item]");
    const open = list.filter({ hasText: "open page" });
    const second = list.filter({ hasText: "second page" });
    const menu = (id: string) =>
      app.evaluate((item) => {
        const shell = window as unknown as { __onMenuEvent?: (menuId: string) => void };
        shell.__onMenuEvent?.(item);
      }, id);

    await appTest.step("WIN-13 Page › Tomorrow moves the open page", async () => {
      await open.click();
      await menu("page_tomorrow");
      const { monthDay } = await dayFrom(app, 1);
      await expect(open.getByRole("button", { name: `Date: ${monthDay}` })).toBeVisible();
    });

    await appTest.step("WIN-13 Page › Rename renames the open page in its row", async () => {
      await menu("page_rename");
      await expect(open.getByRole("textbox")).toBeFocused();
      await app.keyboard.press("Escape");
    });

    await appTest.step("WIN-13 Page › Today moves both selected pages", async () => {
      await second.click({ modifiers: ["ControlOrMeta"] });
      await expect(app.locator("[data-page-list-item][data-selected=true]")).toHaveCount(2);
      await menu("page_today");
      for (const row of [open, second]) {
        await expect(row.getByRole("button", { name: "Date: Today" })).toBeVisible();
      }
    });

    await appTest.step(
      "WIN-13 Page › Complete finishes the open page and never reopens it",
      async () => {
        await second.click();
        await menu("page_complete");
        await app.getByRole("button", { name: /^Completed/ }).click();
        const doneBox = second.getByRole("checkbox", { name: /^Reopen / });
        await expect(doneBox).toBeVisible();
        await menu("page_complete");
        await expect(doneBox).toBeVisible();
      }
    );
  }
);

appTest(
  "the menu bar's Move to Folder… under Page files the open page or the selection, and can create the folder",
  { tag: ["@WIN-13:4"] },
  async ({ app }) => {
    await createFolder(app, "Work");
    await app.getByRole("button", { name: /Inbox/ }).click();
    await quickAdd(app, "open page");
    await quickAdd(app, "second page");
    const list = app.locator("[data-page-list-item]");
    const open = list.filter({ hasText: "open page" });
    const second = list.filter({ hasText: "second page" });
    const search = app.getByPlaceholder("Search or add a folder…");
    const menu = (id: string) =>
      app.evaluate((item) => {
        const shell = window as unknown as { __onMenuEvent?: (menuId: string) => void };
        shell.__onMenuEvent?.(item);
      }, id);

    await appTest.step("WIN-13 Page › Move to Folder… files the open page", async () => {
      await open.click();
      await menu("page_move_to_folder");
      await expect(search).toBeFocused();
      await app.getByRole("dialog").getByRole("button", { name: "Work" }).click();
      await expect(open).toHaveCount(0);
      await expect(search).toHaveCount(0);
    });

    await appTest.step(
      "WIN-13 Page › Move to Folder… files the selection in a folder it creates",
      async () => {
        await quickAdd(app, "third page");
        const third = list.filter({ hasText: "third page" });
        await second.click();
        await third.click({ modifiers: ["ControlOrMeta"] });
        await menu("page_move_to_folder");
        await search.fill("Errands");
        await search.press("Enter");
        await expect(list).toHaveCount(0);

        await sidebarRow(app, "Errands").click();
        await expect(second).toBeVisible();
        await expect(third).toBeVisible();
      }
    );
  }
);

appTest(
  "a page's menu opens its day, tag and repeat pickers beside the row, and each writes",
  { tag: ["@LIST-12:3"] },
  async ({ app }) => {
    await quickAdd(app, "picked page");
    const row = app.locator("[data-page-list-item]").filter({ hasText: "picked page" });

    await appTest.step("LIST-12 When… sets the day from the picker", async () => {
      await row.click({ button: "right" });
      await app.getByRole("menuitem", { exact: true, name: "When…" }).click();
      const picker = app.getByRole("dialog", { name: "Schedule picker" });
      await picker.getByRole("button", { exact: true, name: "Tomorrow" }).click();
      await app.keyboard.press("Escape");
      await expect(picker).not.toBeVisible();
      const { monthDay } = await dayFrom(app, 1);
      await expect(row.getByRole("button", { name: `Date: ${monthDay}` })).toBeVisible();
    });

    await appTest.step("LIST-12 clicking the row's date opens the same picker", async () => {
      await row.getByRole("button", { name: /^Date: / }).click();
      const picker = app.getByRole("dialog", { name: "Schedule picker" });
      await picker.getByRole("button", { exact: true, name: "Today" }).click();
      await app.keyboard.press("Escape");
      await expect(picker).not.toBeVisible();
      await expect(row.getByRole("button", { name: "Date: Today" })).toBeVisible();
      await expect(row).not.toHaveAttribute("aria-current", "true");
    });

    await appTest.step("LIST-12 Tags… creates and adds a tag", async () => {
      await row.click({ button: "right" });
      await app.getByRole("menuitem", { exact: true, name: "Tags…" }).click();
      await app.getByPlaceholder("Search or add a tag…").fill("errand");
      await app.keyboard.press("Enter");
      await app.keyboard.press("Escape");
      await expect(app.getByPlaceholder("Search or add a tag…")).not.toBeVisible();
    });

    await appTest.step("LIST-12 Repeat › Every day makes the page repeat", async () => {
      await row.click({ button: "right" });
      await app.getByRole("menuitem", { exact: true, name: "Repeat" }).click();
      await app.getByRole("menuitemradio", { exact: true, name: "Every day" }).click();
      await expect(app.getByRole("menu")).toHaveCount(0);
    });

    await appTest.step("LIST-12 the page's byline shows the tag and the repeat", async () => {
      await row.click();
      await expect(app.getByRole("button", { name: "Tags: errand" })).toBeVisible();
      await expect(app.getByRole("button", { name: "Repeat: Every day" })).toBeVisible();
    });

    await appTest.step("LIST-12 Repeat › Custom… opens the repeat picker", async () => {
      await row.click({ button: "right" });
      await app.getByRole("menuitem", { exact: true, name: "Repeat" }).click();
      await app.getByRole("menuitemradio", { exact: true, name: "Custom…" }).click();
      const everyDay = app.getByRole("button", { exact: true, name: "Every day" });
      await expect(everyDay).toBeVisible();
      await app.keyboard.press("Escape");
      await expect(everyDay).not.toBeVisible();
    });

    await appTest.step("LIST-12 Repeat › Does not repeat stops it", async () => {
      await row.click({ button: "right" });
      await app.getByRole("menuitem", { exact: true, name: "Repeat" }).click();
      await app.getByRole("menuitemradio", { exact: true, name: "Does not repeat" }).click();
      await expect(app.getByRole("button", { name: "Set repeat" })).toBeVisible();
    });
  }
);

appTest(
  "Cmd+\\ hides the sidebar, a narrow window gets the switcher, and the sidebar resizes and holds",
  { tag: ["@LIST-13"] },
  async ({ app }) => {
    const nav = app.getByRole("navigation", { name: "Workspace navigation" });
    const width = async () => (await nav.boundingBox())?.width ?? 0;

    await appTest.step(
      "LIST-13 the resize handle drags the sidebar wider, and it holds",
      async () => {
        const before = await width();
        const handle = await app.getByRole("separator", { name: "Resize sidebar" }).boundingBox();
        if (!handle) throw new Error("no resize handle");
        await app.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
        await app.mouse.down();
        await app.mouse.move(handle.x + 60, handle.y + handle.height / 2, { steps: 8 });
        await app.mouse.up();
        await expect.poll(width).toBeGreaterThan(before + 40);
        const dragged = await width();
        await app.reload();
        await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
        await expect.poll(width).toBe(dragged);
      }
    );

    await appTest.step("LIST-13 Cmd+\\ hides the sidebar and brings it back", async () => {
      await expect(nav.getByRole("button", { name: "Hide sidebar" })).toBeVisible();
      await app.keyboard.press(mod("Mod+\\"));
      await expect(app.getByRole("button", { name: "Show sidebar" })).toBeVisible();
      await app.keyboard.press(mod("Mod+\\"));
      await expect(nav.getByRole("button", { name: "Hide sidebar" })).toBeVisible();
    });

    await appTest.step(
      "LIST-13 a window too narrow for the sidebar gets the switcher, with the toggle before it",
      async () => {
        const switcher = app.getByRole("button", { name: "Switch view" });
        await expect(switcher).toHaveCount(0);
        await app.setViewportSize({ height: 720, width: 900 });
        await expect(switcher).toBeVisible();
        // Polled, since the switcher shows while the toggle is still where the wide layout put
        // it: measured once, on a slow runner, the toggle read as after the switcher.
        const toggle = app.getByRole("button", { name: "Hide sidebar" });
        await expect
          .poll(
            async () => {
              const t = await toggle.boundingBox();
              const s = await switcher.boundingBox();
              if (!t || !s) return "toggle or switcher not on screen";
              const before = t.x < s.x;
              const sameRow = Math.abs(t.y + t.height / 2 - (s.y + s.height / 2)) < 0.5;
              return before && sameRow
                ? "toggle before the switcher, on its row"
                : `toggle at ${t.x},${t.y}; switcher at ${s.x},${s.y}`;
            },
            { message: "the sidebar toggle sits before the switcher, centred on its row" }
          )
          .toBe("toggle before the switcher, on its row");
        await switcher.click();
        await app
          .getByRole("dialog")
          .getByRole("button", { name: /^Today/ })
          .click();
        await expect(switcher).toContainText("Today");
      }
    );

    await appTest.step(
      "LIST-13 at 200% interface text the sidebar and list fold away and the page takes the window",
      async () => {
        const windowWidth = 1100;
        const emptyPage = app.getByText("Select a page to start editing");
        const emptyPageCentre = async () => {
          const box = await emptyPage.boundingBox();
          return box ? box.x + box.width / 2 : 0;
        };
        await app.setViewportSize({ height: 720, width: windowWidth });
        await app.evaluate(() => localStorage.setItem("pikos:interfaceTextScale", "2"));
        await app.reload();
        await expect(emptyPage).toBeVisible();
        await expect.poll(emptyPageCentre).toBeCloseTo(windowWidth / 2, -2);
      }
    );
  }
);

/** The seeded synced calendar, a native page yesterday and one just after midnight, and a synced
 *  event just after midnight, so today holds one of each that is already over. */
async function seedTodayAgreement(app: Page) {
  appTest.skip(
    testNow().getHours() === 0 && testNow().getMinutes() < 20,
    "the synced one-off has to be over"
  );
  await seedSynced(app);
  await quickAdd(app, "call the landlord");
  await scheduleOnPickerDay(app, "call the landlord", -1);
  await quickAdd(app, "early start @today at 12:05am");
  await bridgeCall(app, "upstream_sync", {
    calendar: "Personal",
    events: [
      {
        end: await stamp(app, 0, "00:15"),
        start: await stamp(app, 0, "00:05"),
        timezone: "America/New_York",
        title: "Dawn call",
      },
    ],
  });
  await app.setViewportSize({ height: 3000, width: 1400 });
  await app.reload();
  await app.getByRole("button", { name: /^Today/ }).click();
  const overdue = await expandOverdue(app);
  await expect(app.locator("[data-page-list-item]").filter({ hasText: "Dawn call" })).toBeVisible();
  return overdue;
}

appTest("Today lists what pikos today lists", { tag: ["@CLI-06"] }, async ({ app }) => {
  await seedTodayAgreement(app);
  const shown = await firstLines(app);

  const db = await bridgeCall<string>(app, "bridge_workspace_path");
  const cli = JSON.parse(
    execFileSync(pikosCli(), ["--db", db, "--json", "today"], { encoding: "utf8" })
  ) as { title: string }[];

  expect(cli.map((p) => p.title).sort()).toEqual([...shown].sort());
});

appTest(
  "the daily summary counts as many today as Today lists, past synced one-off included",
  { tag: ["@SYNC-27:3"] },
  async ({ app }) => {
    const overdue = await seedTodayAgreement(app);
    await overdue.click();
    await expect(overdue).toHaveAttribute("aria-expanded", "false");
    const today = await firstLines(app);
    expect(today).toContain("Dawn call");

    const summary = await bridgeCall<{ overdue: number; today: number } | null>(
      app,
      "bridge_daily_summary"
    );

    expect(summary?.today).toBe(today.length);
  }
);

appTest(
  "deleting a repeating page from its menu asks to delete this date or every date",
  { tag: ["@LIST-15"] },
  async ({ app }) => {
    await quickAdd(app, "buy stamps");
    await quickAdd(app, "water plants every day");
    const items = app.locator("[data-page-list-item]");
    const series = items.filter({ hasText: "water plants" });
    const question = app.getByRole("alertdialog", { name: "Delete “water plants”?" });
    const schedule = (day: string) => app.getByRole("button", { name: `Scheduled: ${day}` });
    async function deleteFromMenu(row: typeof series) {
      await row.click({ button: "right" });
      await app.getByRole("menuitem", { exact: true, name: "Delete" }).click();
    }

    await appTest.step("LIST-15 a plain page deletes at once, with Undo", async () => {
      await deleteFromMenu(items.filter({ hasText: "buy stamps" }));
      await expect(app.getByRole("alertdialog")).toHaveCount(0);
      await expect(items.filter({ hasText: "buy stamps" })).toHaveCount(0);
      await expect(app.getByRole("alert", { name: "Deleted “buy stamps”" })).toBeVisible();
    });

    await appTest.step("LIST-15 a repeating page asks first, and Cancel leaves it", async () => {
      await series.click();
      await expect(schedule("Today")).toBeVisible();
      await deleteFromMenu(series);
      await expect(question).toBeVisible();
      await expect(
        question.getByText("It repeats. Delete just this date, or every date it has left.")
      ).toBeVisible();
      await question.getByRole("button", { name: "Cancel" }).click();
      await expect(question).toHaveCount(0);
      await expect(series).toHaveCount(1);
      await expect(schedule("Today")).toBeVisible();
    });

    await appTest.step(
      "LIST-15 Delete this date moves the page to its next date, and Undo gives it back",
      async () => {
        await deleteFromMenu(series);
        await question.getByRole("button", { name: "Delete this date" }).click();
        await expect(question).toHaveCount(0);
        await expect(schedule("Tomorrow")).toBeVisible();
        const toast = app.getByRole("alert", { name: /Deleted this date of “water plants”/ });
        await toast.getByRole("button", { name: "Undo" }).click();
        await expect(schedule("Today")).toBeVisible();
      }
    );

    await appTest.step("LIST-15 Delete all dates deletes the page, with Undo", async () => {
      await deleteFromMenu(series);
      await question.getByRole("button", { name: "Delete all dates" }).click();
      await expect(question).toHaveCount(0);
      await expect(series).toHaveCount(0);
      const toast = app.getByRole("alert", { name: "Deleted “water plants”" });
      await toast.getByRole("button", { name: "Undo" }).click();
      await expect(series).toHaveCount(1);
    });

    await appTest.step("LIST-15 Cmd+Backspace on a repeating page asks the same", async () => {
      await series.click();
      await expect(schedule("Today")).toBeVisible();
      await series.focus();
      await app.keyboard.press(mod("Mod+Backspace"));
      await expect(question).toBeVisible();
      await question.getByRole("button", { name: "Delete this date" }).click();
      await expect(question).toHaveCount(0);
      await expect(schedule("Tomorrow")).toBeVisible();
    });

    await appTest.step("LIST-15 Cmd+Shift+Backspace in the editor asks too", async () => {
      await app.getByRole("textbox", { name: "Page content" }).click();
      await app.keyboard.press(mod("Mod+Shift+Backspace"));
      await expect(question).toBeVisible();
      await question.getByRole("button", { name: "Cancel" }).click();
      await expect(question).toHaveCount(0);
      await expect(series).toHaveCount(1);
    });

    await appTest.step("LIST-15 a selection with a repeating page deletes at once", async () => {
      await quickAdd(app, "post the letter");
      const plain = items.filter({ hasText: "post the letter" });
      await series.click();
      await plain.click({ modifiers: ["ControlOrMeta"] });
      await expect(app.locator("[data-page-list-item][data-selected=true]")).toHaveCount(2);
      await app.keyboard.press(mod("Mod+Backspace"));
      await expect(app.getByRole("alertdialog")).toHaveCount(0);
      await expect(series).toHaveCount(0);
      await expect(plain).toHaveCount(0);
    });

    await appTest.step("LIST-15 a calendar's series deletes at once", async () => {
      await seedSynced(app);
      const folder = sidebarCalendarRow(
        app.getByRole("group", { name: "Views and folders" }),
        "Personal"
      );
      await folder.click();
      await expect(folder).toHaveAttribute("aria-current", "true");
      const mirror = items.filter({ hasText: "Weekly 1:1 (London)" }).first();
      await deleteFromMenu(mirror);
      await expect(app.getByRole("alertdialog")).toHaveCount(0);
      await expect(
        app.getByRole("alert", { name: /Deleted “Weekly 1:1 \(London\)”/ })
      ).toBeVisible();
    });
  }
);

appTest(
  "Cmd+[ and Cmd+] step back and forward through the pages opened",
  { tag: ["@LIST-16"] },
  async ({ app }) => {
    for (const title of ["first stop", "second stop", "third stop"]) await quickAdd(app, title);
    await createFolder(app, "Errands");
    await app.getByRole("button", { name: /^Inbox/ }).click();
    const items = app.locator("[data-page-list-item]");
    const shown = app.getByLabel("Page title");
    const back = () => app.keyboard.press(mod("Mod+["));
    const forward = () => app.keyboard.press(mod("Mod+]"));
    async function open(title: string) {
      await items.filter({ hasText: title }).click();
      await expect(shown).toHaveText(title);
    }

    await appTest.step(
      "LIST-16 back twice reaches the first, forward once the second",
      async () => {
        await open("first stop");
        await open("second stop");
        await open("third stop");
        await back();
        await expect(shown).toHaveText("second stop");
        await back();
        await expect(shown).toHaveText("first stop");
        await forward();
        await expect(shown).toHaveText("second stop");
      }
    );

    await appTest.step("LIST-16 a run of arrow steps through the list is one step", async () => {
      const order = await firstLines(app);
      await open(order[0]!);
      await app.keyboard.press("ArrowDown");
      await expect(shown).toHaveText(order[1]!);
      await app.keyboard.press("ArrowDown");
      await expect(shown).toHaveText(order[2]!);
      await back();
      await expect(shown).toHaveText(order[0]!);
    });

    await appTest.step("LIST-16 switching folder or calendar week is no step", async () => {
      // Arrowing hides the rows from the pointer until it moves over the list.
      await app.getByRole("group", { name: "Inbox" }).hover();
      await open("first stop");
      await open("third stop");
      await sidebarRow(app.getByRole("group", { name: "Views and folders" }), "Errands").click();
      await openCalendarMode(app);
      await app.getByRole("button", { exact: true, name: "Next week" }).click();
      await back();
      await expect(shown).toHaveText("third stop");
      await back();
      await expect(shown).toHaveText("first stop");
    });

    await appTest.step("LIST-16 a page deleted since is skipped", async () => {
      await app.getByRole("button", { name: /^Inbox/ }).click();
      await open("first stop");
      await open("second stop");
      await open("third stop");
      await items.filter({ hasText: "second stop" }).click({ button: "right" });
      await app.getByRole("menuitem", { exact: true, name: "Delete" }).click();
      await expect(items.filter({ hasText: "second stop" })).toHaveCount(0);
      await expect(shown).toHaveText("third stop");
      await back();
      await expect(shown).toHaveText("first stop");
    });
  }
);

appTest(
  "Cmd-clicking three pages counts them at the foot of the list until the selection clears",
  { tag: ["@LIST-18"] },
  async ({ app }) => {
    for (const title of ["pick one", "pick two", "pick three"]) await quickAdd(app, title);
    const items = app.locator("[data-page-list-item]");
    const count = app.getByRole("status").filter({ hasText: "selected · right-click for actions" });

    await appTest.step("LIST-18 three Cmd-clicks read 3 selected", async () => {
      for (const title of ["pick one", "pick two", "pick three"]) {
        await items.filter({ hasText: title }).click({ modifiers: ["ControlOrMeta"] });
      }
      await expect(count).toHaveText("3 selected · right-click for actions");
    });

    await appTest.step("LIST-18 the count goes when the selection clears", async () => {
      await items.filter({ hasText: "pick two" }).click();
      await expect(count).toHaveCount(0);
    });
  }
);

/** The computed colour of a list row's date, by the row's title. */
function rowDateColour(app: Page, title: string) {
  return app
    .locator("[data-page-list-item]")
    .filter({ hasText: title })
    .getByRole("button", { name: /^Date: / })
    .evaluate((el) => getComputedStyle(el).color);
}

/** Quick Add's words for a clock time: 9:00am, 3:30pm. */
function quickAddTime(hour: number, minutes: "00" | "30") {
  return `${hour % 12 || 12}:${minutes}${hour < 12 ? "am" : "pm"}`;
}

appTest(
  "only the next page due today is amber, an earlier day red, and every other date grey",
  { tag: ["@LIST-19"] },
  async ({ app }) => {
    const hour = await app.evaluate(() => new Date().getHours());
    const hasHoursEitherSide = hour >= 1 && hour <= 22;
    appTest.skip(
      !hasHoursEitherSide,
      "the real writer reads the machine's clock, and in the first and last hour of the day there is no earlier or later hour today"
    );

    await quickAdd(app, "file the report");
    await scheduleOnPickerDay(app, "file the report", -1);
    await quickAdd(app, `morning standup today at ${quickAddTime(hour - 1, "00")}`);
    await quickAdd(app, `lunch walk today at ${quickAddTime(hour + 1, "00")}`);
    await quickAdd(app, `evening call today at ${quickAddTime(hour + 1, "30")}`);
    await quickAdd(app, "renew the permit today");
    await quickAdd(app, `design review ${await typedDate(app, 1)}`);
    await quickAdd(app, `book the venue ${await typedDate(app, 10)}`);
    const colours = async () =>
      Object.fromEntries(
        await Promise.all(
          [
            "file the report",
            "morning standup",
            "lunch walk",
            "evening call",
            "renew the permit",
            "design review",
            "book the venue",
          ].map(async (title) => [title, await rowDateColour(app, title)] as const)
        )
      );

    await appTest.step("LIST-19 the next time today is amber and yesterday red", async () => {
      const seen = await colours();
      const grey = seen["design review"];

      expect(new Set([seen["file the report"], seen["lunch walk"], grey]).size).toBe(3);
      for (const title of [
        "morning standup",
        "evening call",
        "renew the permit",
        "book the venue",
      ]) {
        expect(seen[title], title).toBe(grey);
      }
    });

    await appTest.step(
      "LIST-19 an open page's date chip is red only for an earlier day, and never amber",
      async () => {
        const chipColour = async (title: string) => {
          await app.locator("[data-page-list-item]").filter({ hasText: title }).click();
          await expect(app.getByLabel("Page title")).toHaveText(title);
          return app
            .getByRole("button", { name: /^Scheduled: / })
            .evaluate((el) => getComputedStyle(el).color);
        };
        const red = await chipColour("file the report");
        const earlierToday = await chipColour("morning standup");

        expect(red).toBe((await colours())["file the report"]);
        expect(earlierToday).not.toBe(red);
        expect(await chipColour("lunch walk")).toBe(earlierToday);
      }
    );

    await appTest.step(
      "LIST-19 once the timed pages are done, the all-day page's Today is amber",
      async () => {
        const amber = (await colours())["lunch walk"];
        for (const title of ["lunch walk", "evening call"]) {
          await app
            .locator("[data-page-list-item]")
            .filter({ hasText: title })
            .getByRole("checkbox")
            .click();
        }

        await expect.poll(() => rowDateColour(app, "renew the permit")).toBe(amber);
      }
    );
  }
);

appTest(
  "the page on now says Now in teal on its row and its chip, and the next page keeps the amber",
  { tag: ["@LIST-28"] },
  async ({ app }) => {
    const hour = await app.evaluate(() => new Date().getHours());
    const hasHoursEitherSide = hour >= 1 && hour <= 21;
    appTest.skip(
      !hasHoursEitherSide,
      "the real writer reads the machine's clock, and near either end of the day there is no hour before now or two after it"
    );

    const on = `tax payment today from ${quickAddTime(hour - 1, "00")} to ${quickAddTime(hour + 1, "00")}`;
    await quickAdd(app, on);
    await quickAdd(app, `design review today at ${quickAddTime(hour + 1, "30")}`);
    await quickAdd(app, `evening call today at ${quickAddTime(hour + 2, "30")}`);
    const date = (title: string) =>
      app
        .locator("[data-page-list-item]")
        .filter({ hasText: title })
        .getByRole("button", { name: /^Date: / });

    await appTest.step("LIST-28 the row reads Now, and is heard with its end", async () => {
      await expect(date("tax payment")).toHaveText("Now");
      await expect(date("tax payment")).toHaveAccessibleName(
        `Date: Now, until ${quickAddTime(hour + 1, "00")}, tax payment`
      );
    });

    await appTest.step(
      "LIST-28 Now is its own colour, and amber stays on the next page",
      async () => {
        const now = await rowDateColour(app, "tax payment");
        const next = await rowDateColour(app, "design review");
        const quiet = await rowDateColour(app, "evening call");

        expect(new Set([now, next, quiet]).size).toBe(3);
      }
    );

    await appTest.step("LIST-28 the page's chip says until when, in the row's colour", async () => {
      const now = await rowDateColour(app, "tax payment");
      await app.locator("[data-page-list-item]").filter({ hasText: "tax payment" }).click();
      const chip = app.getByRole("button", {
        name: `Scheduled: Now, until ${quickAddTime(hour + 1, "00")}`,
      });

      await expect(chip).toBeVisible();
      expect(await chip.evaluate((el) => getComputedStyle(el).color)).toBe(now);
    });
  }
);

appTest(
  "after Move to today, a calendar page left overdue says on hover that its calendar sets the date",
  { tag: ["@LIST-20"] },
  async ({ app }) => {
    await seedSynced(app);
    await quickAdd(app, "call the landlord");
    await scheduleOnPickerDay(app, "call the landlord", -1);
    await app.getByRole("button", { name: /^Today/ }).click();
    await expandOverdue(app);
    const items = app.locator("[data-page-list-item]");
    const date = (title: string) =>
      items.filter({ hasText: title }).getByRole("button", { name: /^Date: / });

    await app.getByRole("button", { name: "Move to today" }).click();
    await expect(app.getByRole("alert", { name: /^Moved 1 page to today\. Left / })).toBeVisible();

    await appTest.step("LIST-20 the calendar page's date tooltip ends with why", async () => {
      await date("Budget sign-off").hover();
      await expect(date("Budget sign-off")).toHaveAttribute(
        "title",
        /Its calendar sets this date$/
      );
      await expect(date("call the landlord")).not.toHaveAttribute("title", /calendar/);
    });
  }
);

appTest(
  "a [[link]] written with the CLI links the page, reads back by its new title, and survives being written back",
  { tag: ["@CLI-16"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "CLI-16 runs the real CLI on the real writer's file");
    await quickAdd(app, "Plans");
    await quickAdd(app, "Garden journal");
    const db = await bridgeCall<string>(app, "bridge_workspace_path");
    const journal = app.locator("[data-page-list-item]").filter({ hasText: "Garden journal" });
    const id = (await journal.getAttribute("data-page-id"))!;
    const cli = (...args: string[]) =>
      execFileSync(pikosCli(), ["--db", db, ...args], { encoding: "utf8" });
    const body = app.getByRole("textbox", { name: "Page content" });
    const link = (title: string) => body.getByRole("button", { exact: true, name: title });
    async function writeBody(text: string) {
      cli("update", id, "--content", text);
      await ringDoorbell(app);
      await app.locator("[data-page-list-item]").filter({ hasText: "Plans" }).click();
      await journal.click();
      await expect(app.getByLabel("Page title")).toHaveText("Garden journal");
    }

    await appTest.step("CLI-16 pikos update --content makes the link", async () => {
      await writeBody("See [[Plans]]");
      await expect(link("Plans")).toBeVisible();
    });

    await appTest.step(
      "CLI-16 after a rename in the app, pikos read gives the new title",
      async () => {
        await app.locator("[data-page-list-item]").filter({ hasText: "Plans" }).click();
        await app.getByLabel("Page title").click();
        await app.keyboard.press(mod("Mod+a"));
        await app.keyboard.type("Plans for spring");
        await app.keyboard.press("Enter");
        await flushWrites(app);
        expect(cli("read", id)).toContain("See [[Plans for spring]]");
      }
    );

    await appTest.step("CLI-16 writing that back keeps the link", async () => {
      await writeBody("See [[Plans for spring]]");
      await link("Plans for spring").click();
      await expect(app.getByLabel("Page title")).toHaveText("Plans for spring");
    });

    await appTest.step("CLI-16 a title no page has stays plain text", async () => {
      await writeBody("See [[Nobody here]]");
      await expect(body).toHaveText("See [[Nobody here]]");
      await expect(body.getByRole("button")).toHaveCount(0);
    });
  }
);
