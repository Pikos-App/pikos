import { expect } from "@playwright/test";

import { test as appTest, createFolder, quickAdd, sidebarRow } from "./fixtures";

appTest(
  "a folder's count shows while it is selected and hides once it isn't, without moving its name, and Inbox's always shows",
  async ({ app }) => {
    const sidebar = app.getByRole("group", { name: "Views and folders" });
    await createFolder(app, "Projects");
    await quickAdd(app, "folder page");
    const projects = sidebar.getByRole("button", { exact: true, name: "Projects 1" });
    // The wrapper fades, not the rolling number inside it.
    const count = projects.locator('[aria-hidden="true"]', { hasText: /^1$/ }).first();
    const name = projects.getByText("Projects", { exact: true });
    await expect(count).toHaveCSS("opacity", "1");
    const shownBox = await name.boundingBox();

    await app.getByRole("button", { name: /^Inbox/ }).click();
    await quickAdd(app, "inbox page");

    await expect(count).toHaveCSS("opacity", "0");
    expect(await name.boundingBox()).toEqual(shownBox);

    await projects.hover();
    await expect(count).toHaveCSS("opacity", "1");
    expect(await name.boundingBox()).toEqual(shownBox);

    const inbox = sidebar.getByRole("button", { exact: true, name: "Inbox 1" });
    await expect(inbox.getByText("1", { exact: true })).toHaveCSS("opacity", "1");
  }
);

appTest("create and navigate folders @smoke", async ({ app }) => {
  const sidebar = app.getByRole("group", { name: "Views and folders" });
  const folderBtn = sidebarRow(sidebar, "Projects");

  await createFolder(app, "Projects");

  await expect(folderBtn).toHaveAttribute("aria-current", "true");
  await expect(app.getByText("No pages")).toBeVisible();

  await quickAdd(app, "folder page");
  await expect(app.locator("[data-page-list-item]").getByText("folder page")).toBeVisible();

  await app.getByRole("button", { name: /Inbox/ }).click();
  await expect(
    app.locator("[data-page-list-item]").filter({ hasText: "folder page" })
  ).not.toBeVisible();

  await folderBtn.click({ button: "right" });
  await app.getByRole("menuitem", { name: "Delete" }).click();

  await expect(folderBtn).not.toBeVisible();
  const toast = app.getByRole("alert", { name: /Projects/ });
  await expect(toast).toBeVisible();

  // Child pages are soft-deleted (not moved to Inbox)
  await app.getByRole("button", { name: /Inbox/ }).click();
  await expect(
    app.locator("[data-page-list-item]").filter({ hasText: "folder page" })
  ).not.toBeVisible();

  await toast.getByRole("button", { name: /Undo/ }).click();
  await expect(folderBtn).toBeVisible();
  await folderBtn.click();
  await expect(app.locator("[data-page-list-item]").getByText("folder page")).toBeVisible();
});

appTest("drag a folder to reorder its position in the sidebar", async ({ app }) => {
  // New folders insert at the top; read the actual order rather than assume it.
  await createFolder(app, "Alpha");
  await createFolder(app, "Beta");
  await createFolder(app, "Gamma");

  const sidebar = app.getByRole("group", { name: "Views and folders" });
  const folderItems = sidebar.locator(
    '[role="button"][aria-label="Alpha"], [role="button"][aria-label="Beta"], [role="button"][aria-label="Gamma"]'
  );
  await expect(folderItems).toHaveCount(3);

  async function readOrder(): Promise<string[]> {
    const names: string[] = [];
    const count = await folderItems.count();
    for (let i = 0; i < count; i++) {
      names.push((await folderItems.nth(i).getAttribute("aria-label")) ?? "");
    }
    return names;
  }
  const initial = await readOrder();
  expect(initial).toHaveLength(3);

  // dnd-kit activates after 8 px: nudge before moving onto the target.
  const lastFolder = sidebarRow(sidebar, initial[2]!);
  const firstFolder = sidebarRow(sidebar, initial[0]!);
  const lastBox = await lastFolder.boundingBox();
  const firstBox = await firstFolder.boundingBox();
  if (!lastBox || !firstBox) throw new Error("folder box missing");

  await app.mouse.move(lastBox.x + lastBox.width / 2, lastBox.y + lastBox.height / 2);
  await app.mouse.down();
  await app.mouse.move(lastBox.x + lastBox.width / 2, lastBox.y + lastBox.height / 2 - 16, {
    steps: 4,
  });
  await app.mouse.move(firstBox.x + firstBox.width / 2, firstBox.y + firstBox.height / 2, {
    steps: 10,
  });
  await app.mouse.up();

  // The reorder is optimistic, so the DOM updates a tick after dragEnd; wait for the leading folder to flip.
  await expect
    .poll(async () => (await folderItems.first().getAttribute("aria-label")) ?? "")
    .not.toBe(initial[0]);

  const reordered = await readOrder();
  expect(reordered).toHaveLength(3);
  expect([...reordered].sort()).toEqual([...initial].sort());
  expect(reordered).not.toEqual(initial);
});

appTest(
  "the sidebar badges follow a page as it's created, moved, completed and deleted",
  async ({ app }) => {
    const sidebar = app.getByRole("group", { name: "Views and folders" });
    const badge = (name: string, count: number) =>
      expect(sidebar.getByRole("button", { name: new RegExp(`^${name}`) }).first()).toHaveText(
        new RegExp(`^${name}${count ? `\\s*${count}` : ""}$`)
      );
    const row = (title: string) => app.locator("[data-page-list-item]").filter({ hasText: title });

    await createFolder(app, "Errands");
    await app.getByRole("button", { name: /^Inbox/ }).click();
    await quickAdd(app, "Post the letter");
    await quickAdd(app, "Call the bank today");
    await badge("Inbox", 2);
    await badge("Today", 1);

    await row("Post the letter").click({ button: "right" });
    await app.getByRole("menuitem", { name: "Move to folder" }).click();
    await app.getByRole("menuitemradio", { name: /Errands/ }).click();
    await badge("Inbox", 1);
    await badge("Errands", 1);
    await expect(sidebarRow(sidebar, "Errands")).toHaveAccessibleName("Errands 1");

    await row("Call the bank")
      .getByRole("checkbox", { name: /^Complete / })
      .click();
    await badge("Inbox", 0);
    await badge("Today", 0);

    await sidebar.getByRole("button", { name: /^Errands/ }).click();
    await row("Post the letter").click({ button: "right" });
    await app.getByRole("menuitem", { name: "Delete" }).click();
    await badge("Errands", 0);
    await expect(sidebarRow(sidebar, "Errands")).toHaveAccessibleName("Errands");
  }
);
