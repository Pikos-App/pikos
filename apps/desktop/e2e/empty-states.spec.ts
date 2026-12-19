import { test as appTest, expect, mod, quickAdd, typedDate } from "./fixtures";

appTest(
  "Today view with no scheduled pages shows the empty state @smoke",
  { tag: ["@LIST-02:3"] },
  async ({ app }) => {
    // From Inbox: with Today active, QuickAdd anchors the schedule to today.
    await quickAdd(app, "fresh capture");

    await app.getByRole("button", { name: /^Today/ }).click();
    await expect(app.getByText("Nothing scheduled for today")).toBeVisible();
    await expect(
      app.locator("[data-page-list-item]").filter({ hasText: "fresh capture" })
    ).not.toBeVisible();

    await expect(app.locator("[data-page-list-item]")).toHaveCount(0);
  }
);

appTest("Today says the day is done once its last page is ticked", async ({ app }) => {
  await quickAdd(app, "call the dentist today");
  await app.getByRole("button", { name: /^Today/ }).click();
  await app.getByRole("checkbox", { name: /^Complete call the dentist/ }).click();

  await expect(app.getByText("All done for today")).toBeVisible();
  await expect(app.getByText("Nothing scheduled for today")).not.toBeVisible();
});

appTest(
  "a done day says how many pages were finished and what tomorrow starts with",
  async ({ app }) => {
    await quickAdd(app, "call the dentist today");
    await quickAdd(app, "pay the rent today");
    const tomorrow = await typedDate(app, 1);
    await quickAdd(app, `standup ${tomorrow} 9:30am`);
    await quickAdd(app, `review the plan ${tomorrow} 11am`);
    await app.getByRole("button", { name: /^Today/ }).click();
    await app.getByRole("checkbox", { name: /^Complete call the dentist/ }).click();
    await app.getByRole("checkbox", { name: /^Complete pay the rent/ }).click();

    await expect(app.getByText("All done for today")).toBeVisible();
    await expect(app.getByText("You finished 2 pages.")).toBeVisible();
    await expect(
      app.getByText("Tomorrow starts with standup at 9:30am, and 1 more.")
    ).toBeVisible();
    await expect(app.getByText("to create a new page.")).toHaveCount(0);

    await app.getByRole("button", { name: "See tomorrow" }).click();
    await expect(app.getByRole("heading", { name: "Upcoming" })).toBeVisible();
  }
);

appTest("a done day with nothing tomorrow doesn't mention tomorrow", async ({ app }) => {
  await quickAdd(app, "call the dentist today");
  await app.getByRole("button", { name: /^Today/ }).click();
  await app.getByRole("checkbox", { name: /^Complete call the dentist/ }).click();

  await expect(app.getByText("You finished 1 page.")).toBeVisible();
  await expect(app.getByText(/^Tomorrow starts with/)).toHaveCount(0);
});

appTest("an emptied Inbox says it's clear", async ({ app }) => {
  await expect(app.getByText("Nothing here yet")).toBeVisible();
  await quickAdd(app, "a loose thought");
  await app.getByRole("checkbox", { name: /^Complete a loose thought/ }).click();

  await expect(app.getByText("Inbox clear")).toBeVisible();
  await expect(app.getByText("Everything’s filed or dated.")).toBeVisible();
  await expect(app.getByText("Nothing here yet")).toHaveCount(0);
});

appTest("an empty Trash states the 30-day rule once", async ({ app }) => {
  await app.getByRole("button", { exact: true, name: "Trash" }).click();

  await expect(app.getByText("Nothing deleted")).toBeVisible();
  await expect(app.getByText(/30 days/)).toHaveCount(1);
});

appTest("Today isn't done when only an earlier day's page is ticked", async ({ app }) => {
  await quickAdd(app, `water the plants ${await typedDate(app, -1)}`);
  await app.getByRole("button", { name: /^Today/ }).click();
  await app.getByRole("button", { name: /^Overdue/ }).click();
  await app.getByRole("checkbox", { name: /^Complete water the plants/ }).click();

  await expect(app.getByText("Nothing scheduled for today")).toBeVisible();
});

appTest(
  "search palette: 'No pages found' empty + 'Show completed' toggles in completed matches",
  async ({ app }) => {
    await quickAdd(app, "active draft");
    await quickAdd(app, "archive item");

    const archive = app.locator("[data-page-list-item]").filter({ hasText: "archive item" });
    await archive.getByRole("checkbox", { name: /^Complete / }).click();
    await expect(archive).not.toBeVisible();

    await app.keyboard.press(mod("Mod+k"));
    const palette = app.getByRole("dialog", { name: "Search pages" });
    await expect(palette).toBeVisible();
    const input = palette.getByPlaceholder("Search pages, or > for commands…");
    await input.fill("nonexistentquery");

    await expect(palette.getByText("No pages found")).toBeVisible();

    await input.fill("");
    await input.fill("archive");
    const showCompletedBtn = palette.getByRole("button", { name: /^Show completed · \d+/ });
    await expect(showCompletedBtn).toBeVisible();
    await expect(palette.getByText("archive item")).not.toBeVisible();

    await showCompletedBtn.click();
    await expect(palette.getByText("archive item")).toBeVisible();
    await expect(palette.getByRole("button", { name: "Hide completed · 1" })).toBeVisible();
  }
);

appTest(
  "deleting a scheduled page removes its calendar chip",
  { tag: ["@TRASH-01:5"] },
  async ({ app }) => {
    // "lunch today" parses cleanly; bare "today" anchors the date.
    await quickAdd(app, "lunch today");

    const calendarBtn = app.getByRole("button", { name: "Show calendar" });
    await calendarBtn.click();
    await expect(app.getByRole("region", { name: "Week calendar" })).toBeVisible();

    const calendar = app.getByRole("region", { name: "Week calendar" });
    const chip = calendar.getByRole("button", { name: "lunch" });
    await expect(chip).toHaveCount(1);

    // Delete from the list: the calendar chip's context menu takes a different code path.
    const editorBtn = app.getByRole("button", { name: "Show page" });
    await editorBtn.click();
    const item = app.locator("[data-page-list-item]").filter({ hasText: "lunch" });
    await item.click({ button: "right" });
    await app.getByRole("menuitem", { name: "Delete" }).click();

    await expect(item).not.toBeVisible();

    await calendarBtn.click();
    await expect(app.getByRole("region", { name: "Week calendar" })).toBeVisible();
    await expect(calendar.getByRole("button", { name: "lunch" })).toHaveCount(0);
  }
);
