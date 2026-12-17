import { expect } from "@playwright/test";

import { test as appTest, mod, openEditorForPage, quickAdd } from "./fixtures";

appTest("today view shows scheduled pages @smoke", { tag: ["@LIST-02:3"] }, async ({ app }) => {
  await quickAdd(app, "my scheduled task @today");
  await quickAdd(app, "unscheduled task");

  await app.getByRole("button", { name: /^Today/ }).click();

  await expect(app.locator("[data-page-list-item]").getByText("my scheduled task")).toBeVisible();
  await expect(
    app.locator("[data-page-list-item]").filter({ hasText: "unscheduled task" })
  ).not.toBeVisible();
});

appTest("toggle editor and calendar view @smoke", { tag: ["@LIST-14:2"] }, async ({ app }) => {
  const editorBtn = app.getByRole("button", { name: "Editor view" });
  const calendarBtn = app.getByRole("button", { name: "Calendar view" });

  await expect(editorBtn).toHaveAttribute("aria-pressed", "true");
  await expect(calendarBtn).toHaveAttribute("aria-pressed", "false");

  await app.keyboard.press(mod("Mod+Shift+c"));
  await expect(app.getByRole("region", { name: "Week calendar" })).toBeVisible();
  await expect(calendarBtn).toHaveAttribute("aria-pressed", "true");
  await expect(editorBtn).toHaveAttribute("aria-pressed", "false");

  await app.keyboard.press(mod("Mod+Shift+c"));
  await expect(app.getByRole("region", { name: "Week calendar" })).not.toBeVisible();
  await expect(editorBtn).toHaveAttribute("aria-pressed", "true");
});

appTest(
  "the page and calendar switcher sits in one place with a page open, none open, and the calendar",
  async ({ app }) => {
    const switcher = app.getByRole("group", { name: "Show" });
    const place = async () => {
      const box = await switcher.boundingBox();
      if (!box) throw new Error("the page and calendar switcher has no box");
      return { x: Math.round(box.x), y: Math.round(box.y) };
    };

    const noPage = await place();

    await quickAdd(app, "pack the bags");
    await openEditorForPage(app, "pack the bags");
    await expect(app.getByRole("button", { name: "More" })).toBeVisible();
    expect(await place()).toEqual(noPage);

    await app.keyboard.press(mod("Mod+Shift+c"));
    await expect(app.getByRole("region", { name: "Week calendar" })).toBeVisible();
    await expect(app.getByRole("button", { name: "More" })).toHaveCount(0);
    expect(await place()).toEqual(noPage);
  }
);

appTest("sidebar collapse and expand @smoke", async ({ app }) => {
  await expect(app.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();

  await app.getByRole("button", { name: "Collapse sidebar" }).click();

  await expect(app.getByRole("button", { name: "Expand sidebar" })).toBeVisible();

  await app.getByRole("button", { name: "Expand sidebar" }).click();

  await expect(app.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
  await expect(app.getByRole("button", { name: /Inbox/ })).toBeVisible();
});
