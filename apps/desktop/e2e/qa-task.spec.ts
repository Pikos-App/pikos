import {
  test as appTest,
  expect,
  flushWrites,
  mod,
  openCalendarMode,
  quickAdd,
  sidebarRow,
} from "./fixtures";

appTest(
  "tags added and removed in the tag picker update the chip and persist",
  { tag: ["@TASK-03"] },
  async ({ app, storage }) => {
    appTest.skip(
      storage !== "bridge",
      "TASK-03 reloads, and the mock keeps nothing across a reload"
    );
    await quickAdd(app, "Field research");
    const row = app.locator("[data-page-list-item]").filter({ hasText: "Field research" });
    await row.click();
    const search = app.getByPlaceholder("Search or add a tag…");

    await appTest.step("TASK-03 adding two tags shows both on the chip", async () => {
      await app.getByRole("button", { name: "Tags: none" }).click();
      for (const tag of ["research", "travel"]) {
        await search.fill(tag);
        await app.keyboard.press("Enter");
      }
      await app.keyboard.press("Escape");
      await expect(
        app.getByRole("button", { name: /^Tags: (research, travel|travel, research)$/ })
      ).toBeVisible();
    });

    await appTest.step("TASK-03 removing one leaves the other", async () => {
      await app.getByRole("button", { name: /^Tags: / }).click();
      await app.getByRole("button", { name: "#research" }).click();
      await app.keyboard.press("Escape");
      await expect(app.getByRole("button", { name: "Tags: travel" })).toBeVisible();
    });

    await appTest.step("TASK-03 the tags persist across a relaunch", async () => {
      await flushWrites(app);
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
      await row.click();
      await expect(app.getByRole("button", { name: "Tags: travel" })).toBeVisible();
    });
  }
);

appTest(
  "a page's status changes from the byline, both ways, and persists",
  { tag: ["@TASK-01"] },
  async ({ app, storage }) => {
    appTest.skip(
      storage !== "bridge",
      "TASK-01 reloads, and the mock keeps nothing across a reload"
    );
    await quickAdd(app, "Send the invoice");
    const row = app.locator("[data-page-list-item]").filter({ hasText: "Send the invoice" });
    const completed = app.getByRole("button", { exact: true, name: "Completed" });
    await row.click();

    await appTest.step("TASK-01 Complete finishes the page", async () => {
      await app.getByRole("button", { exact: true, name: "Complete" }).click();
      await expect(app.getByRole("button", { exact: true, name: "Reopen" })).toBeVisible();
      await expect(row).toHaveCount(0);
    });

    await appTest.step("TASK-01 the status persists across a relaunch", async () => {
      await flushWrites(app);
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
      await expect(row).toHaveCount(0);
      await completed.click();
      await expect(row.getByRole("checkbox", { name: /^Reopen / })).toBeVisible();
    });

    await appTest.step("TASK-01 Reopen reopens it, and that persists too", async () => {
      await row.click();
      await app.getByRole("button", { exact: true, name: "Reopen" }).click();
      await expect(app.getByRole("button", { exact: true, name: "Complete" })).toBeVisible();
      await flushWrites(app);
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
      await expect(row.getByRole("checkbox", { name: /^Complete / })).toBeVisible();
    });
  }
);

appTest(
  "a page is skipped and brought back from the box, the row menu, the keyboard and the open page",
  { tag: ["@TASK-04"] },
  async ({ app }) => {
    await quickAdd(app, "Write proposal today");
    const row = app.locator("[data-page-list-item]").filter({ hasText: "Write proposal" });
    const notice = app.getByRole("alert", { name: /Skipped “Write proposal”/ });
    const openBox = row.getByRole("checkbox", { name: "Complete Write proposal" });
    const skippedBox = row.getByRole("checkbox", { name: "Reopen Write proposal" });
    await app.getByRole("button", { name: /Inbox/ }).click();

    async function expectSkipped() {
      await expect(notice).toBeVisible();
      await expect(row).toHaveCount(0);
    }

    await appTest.step("TASK-04 Option-click skips it, and Undo brings it back", async () => {
      await openBox.click({ modifiers: ["Alt"] });
      await expectSkipped();
      await app.keyboard.press(mod("Mod+z"));
      await expect(openBox).toBeVisible();
    });

    await appTest.step("TASK-04 the row menu skips it", async () => {
      await row.click({ button: "right" });
      await app.getByRole("menuitem", { exact: true, name: "Skip" }).click();
      await expectSkipped();
    });

    await appTest.step("TASK-04 Today leaves it out", async () => {
      await sidebarRow(app, "Today").click();
      await expect(openBox).toHaveCount(0);
      await app.getByRole("button", { name: /Inbox/ }).click();
    });

    await appTest.step(
      "TASK-04 Completed shows it with a dash, and a click reopens it",
      async () => {
        await app.getByRole("button", { exact: true, name: "Completed" }).click();
        await expect(skippedBox).toHaveAttribute("aria-checked", "mixed");
        await skippedBox.click();
        await expect(openBox).toBeVisible();
      }
    );

    await appTest.step("TASK-04 Shift+Space skips the selected page", async () => {
      await row.click();
      await row.press("Shift+Space");
      await expect(skippedBox).toHaveAttribute("aria-checked", "mixed");
      await skippedBox.click();
      await expect(openBox).toBeVisible();
    });

    await appTest.step("TASK-04 the open page's More menu skips it", async () => {
      await row.click();
      await app.getByRole("button", { name: /^More/ }).click();
      await app.getByRole("menuitem", { exact: true, name: "Skip" }).click();
      await expect(skippedBox).toHaveAttribute("aria-checked", "mixed");
    });
  }
);

appTest(
  "each of the four priorities shows in the header, the list and the calendar",
  { tag: ["@TASK-02"] },
  async ({ app }) => {
    await quickAdd(app, "Quarterly plan today at 3pm");
    const row = app.locator("[data-page-list-item]").filter({ hasText: "Quarterly plan" });
    const checkbox = row.getByRole("checkbox", { name: /^Complete / });
    const border = () => checkbox.evaluate((el) => getComputedStyle(el).borderColor);
    await row.click();
    const plain = await border();
    const borders: Record<string, string> = {};
    const labels: Record<string, string> = {};

    for (const level of ["Urgent", "High", "Medium", "Low"] as const) {
      await appTest.step(`TASK-02 ${level} shows in the header, list and calendar`, async () => {
        await app.getByRole("button", { name: /^Priority: / }).click();
        await app.getByRole("menuitemradio", { name: new RegExp(level) }).click();
        const chip = app.getByRole("button", { name: `Priority: ${level}` });
        await expect(chip).toBeVisible();
        borders[level] = await border();
        labels[level] = await chip
          .getByText(level, { exact: true })
          .evaluate((el) => getComputedStyle(el).color);

        await openCalendarMode(app);
        await app
          .getByRole("region", { name: "Week calendar" })
          .getByRole("button", { name: /^Quarterly plan, / })
          .click();
        await expect(app.getByRole("button", { name: `Priority: ${level}` })).toBeVisible();
        await app.keyboard.press("Escape");
        // The popover fades out before it leaves the page, and its own priority button with it.
        await expect(app.getByRole("dialog")).toHaveCount(0);
        await app.getByRole("button", { name: "Show page" }).click();
      });
    }

    await appTest.step("TASK-02 the list marks Urgent and High apart from the rest", () => {
      expect(borders["Urgent"]).not.toBe(plain);
      expect(borders["High"]).not.toBe(plain);
      expect(borders["Urgent"]).not.toBe(borders["High"]);
      expect(borders["Medium"]).toBe(plain);
      expect(borders["Low"]).toBe(plain);
    });

    await appTest.step("TASK-02 the header names Urgent in its own colour", () => {
      expect(labels["Urgent"]).toBe(borders["Urgent"]);
      expect(labels["Urgent"]).not.toBe(labels["Medium"]);
    });
  }
);
