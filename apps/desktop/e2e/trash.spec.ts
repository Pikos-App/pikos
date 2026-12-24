// The trash: where a soft delete stays recoverable once the undo toast is gone.

import { expect } from "@playwright/test";

import { test as appTest, mod, quickAdd } from "./fixtures";

/** Delete through the row's context menu, then let the undo toast expire the
 *  way it does for a user who walks away — which is the state the trash exists
 *  for. Dismissing it by hand would be the same soft delete, but waiting is
 *  what proves the page is only reachable through the trash afterwards. */
async function deleteAndLetUndoLapse(app: Parameters<typeof quickAdd>[0], title: string) {
  const row = app.locator("[data-page-list-item]").filter({ hasText: title });
  await expect(row).toBeVisible();
  await row.click({ button: "right" });
  await app.getByRole("menuitem", { name: "Delete" }).click();
  await expect(row).not.toBeVisible();
  const toast = app.getByRole("alert", { name: new RegExp(title) });
  await expect(toast).toBeVisible();
  await expect(toast).not.toBeVisible({ timeout: 15_000 });
}

function openTrash(app: Parameters<typeof quickAdd>[0]) {
  // exact: the panel's own "Empty trash" button also matches otherwise.
  return app.getByRole("button", { exact: true, name: "Trash" }).click();
}

appTest(
  "a deleted page waits in the trash and restores from it",
  { tag: ["@TRASH-04"] },
  async ({ app }) => {
    await quickAdd(app, "notes from the offsite");
    await deleteAndLetUndoLapse(app, "notes from the offsite");

    await openTrash(app);
    const trash = app.getByRole("list", { name: "Deleted pages" });
    await expect(trash).toContainText("notes from the offsite");
    await expect(trash).toContainText("Deleted today");

    await app.getByRole("button", { name: "Restore notes from the offsite" }).click();

    // Back in the live list without a reload — restore goes through the same
    // re-read the undo toast uses.
    await expect(app.getByText("Nothing deleted")).toBeVisible();

    await app.getByRole("button", { name: /^Inbox/ }).click();
    await expect(
      app.locator("[data-page-list-item]").filter({ hasText: "notes from the offsite" })
    ).toBeVisible();
  }
);

appTest("emptying the trash destroys what was in it", async ({ app }) => {
  await quickAdd(app, "draft to abandon");
  await deleteAndLetUndoLapse(app, "draft to abandon");

  await openTrash(app);
  await expect(app.getByRole("list", { name: "Deleted pages" })).toContainText("draft to abandon");

  await app.getByRole("button", { name: "Empty trash…" }).click();
  await app.getByRole("alertdialog").getByRole("button", { name: "Empty trash" }).click();

  await expect(app.getByText("Nothing deleted")).toBeVisible();

  // And it stays gone: leaving and coming back reads the database, not a cached list.
  await app.getByRole("button", { name: /^Inbox/ }).click();
  await openTrash(app);
  await expect(app.getByText("Nothing deleted")).toBeVisible();
});

// The trash is its own panel, so opening it unmounts the page list; the delete shortcut,
// registered inside the list, must still work there.
appTest("the trash stays live and the delete shortcut survives it", async ({ app }) => {
  await quickAdd(app, "already in the bin");
  await deleteAndLetUndoLapse(app, "already in the bin");
  await quickAdd(app, "deleted while looking at the bin");

  await openTrash(app);
  const trash = app.getByRole("list", { name: "Deleted pages" });
  await expect(trash).toContainText("already in the bin");

  // Open the page the shortcut will act on, without leaving the trash view: the
  // editor keeps an active page whichever panel holds the middle column.
  await app.getByRole("button", { name: /^Inbox/ }).click();
  await app
    .locator("[data-page-list-item]")
    .filter({ hasText: "deleted while looking at the bin" })
    .click();
  await openTrash(app);

  await app.keyboard.press(mod("Mod+Shift+Backspace"));

  // No navigation between the delete and the assertion: the row must arrive without leaving the view.
  await expect(trash).toContainText("deleted while looking at the bin");
});

/** A soft delete, without waiting out the undo toast: the trash lists the page at once. */
async function deleteRow(app: Parameters<typeof quickAdd>[0], title: string) {
  const row = app.locator("[data-page-list-item]").filter({ hasText: title });
  await row.click({ button: "right" });
  await app.getByRole("menuitem", { exact: true, name: "Delete" }).click();
  await expect(row).toHaveCount(0);
}

function trashRow(app: Parameters<typeof quickAdd>[0], title: string) {
  return app
    .getByRole("list", { name: "Deleted pages" })
    .getByRole("listitem")
    .filter({ hasText: title });
}

appTest(
  "a trash row acts through a Restore icon and a More menu, and never puts Delete forever beside Restore",
  async ({ app }) => {
    for (const title of ["keep or toss", "second thought"]) {
      await quickAdd(app, title);
      await deleteRow(app, title);
    }
    await openTrash(app);
    const trash = app.getByRole("list", { name: "Deleted pages" });

    await appTest.step("the row carries two icons and no words to click", async () => {
      await expect(trash.getByRole("button", { name: /forever/ })).toHaveCount(0);
      await expect(app.getByRole("button", { name: "Restore keep or toss" })).toHaveText("");
      await expect(app.getByRole("button", { name: "More actions for keep or toss" })).toHaveText(
        ""
      );
    });

    await appTest.step("More holds Restore, then Delete forever…, and Escape returns", async () => {
      const more = app.getByRole("button", { name: "More actions for keep or toss" });
      await more.click();
      await expect(app.getByRole("menu").getByRole("menuitem")).toHaveText([
        "Restore",
        "Delete forever…",
      ]);
      await app.keyboard.press("Escape");
      await expect(app.getByRole("menu")).toHaveCount(0);
      await expect(more).toBeFocused();
    });

    await appTest.step("right-clicking the row opens the same menu", async () => {
      await trashRow(app, "keep or toss").click({ button: "right" });
      await expect(app.getByRole("menu").getByRole("menuitem")).toHaveText([
        "Restore",
        "Delete forever…",
      ]);
      await app.getByRole("menuitem", { name: "Delete forever…" }).click();
      const confirm = app.getByRole("alertdialog", { name: "Delete this page forever?" });
      await confirm.getByRole("button", { name: "Delete forever" }).click();
      await expect(trashRow(app, "keep or toss")).toHaveCount(0);
    });

    await appTest.step("More's Restore puts the page back", async () => {
      await app.getByRole("button", { name: "More actions for second thought" }).click();
      await app.getByRole("menuitem", { name: "Restore" }).click();
      await expect(app.getByText("Nothing deleted")).toBeVisible();
    });
  }
);

appTest(
  "acting on a trash row from the keyboard moves focus to the next row, and Restore says where the page went",
  async ({ app }) => {
    for (const title of ["oldest gone", "middle gone", "newest gone"]) {
      await quickAdd(app, title);
      await deleteRow(app, title);
    }
    await openTrash(app);
    // Newest first, as the trash lists them.
    await expect(app.getByRole("list", { name: "Deleted pages" }).getByRole("listitem")).toHaveText(
      [/newest gone/, /middle gone/, /oldest gone/]
    );

    await appTest.step("Delete forever from More lands on the next row's More", async () => {
      await app.getByRole("button", { name: "More actions for newest gone" }).focus();
      await app.keyboard.press("Enter");
      await expect(app.getByRole("menuitem", { name: "Restore" })).toBeFocused();
      await app.keyboard.press("ArrowDown");
      await expect(app.getByRole("menuitem", { name: "Delete forever" })).toBeFocused();
      await app.keyboard.press("Enter");
      const confirm = app.getByRole("alertdialog", { name: "Delete this page forever?" });
      await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
      await confirm.getByRole("button", { name: "Delete forever" }).click();
      await expect(confirm).toHaveCount(0);
      await expect(app.getByRole("button", { name: "More actions for middle gone" })).toBeFocused();
    });

    await appTest.step("Restore lands on the next row's Restore and names the folder", async () => {
      await app.getByRole("button", { name: "Restore middle gone" }).focus();
      await app.keyboard.press("Enter");
      await expect(
        app.getByRole("status").filter({ hasText: "Restored “middle gone” to Inbox" })
      ).toBeVisible();
      await expect(app.getByRole("button", { name: "Restore oldest gone" })).toBeFocused();
    });

    await appTest.step("restoring the last row lands on the Trash heading", async () => {
      await app.keyboard.press("Enter");
      await expect(app.getByText("Nothing deleted")).toBeVisible();
      await expect(app.getByRole("heading", { name: "Trash" })).toBeFocused();
    });
  }
);

appTest(
  "the sidebar's Trash row empties the trash from its right-click menu, from any view",
  async ({ app }) => {
    const sidebarTrash = app.getByRole("button", { exact: true, name: "Trash" });
    await quickAdd(app, "swept from the inbox");
    await deleteRow(app, "swept from the inbox");

    await appTest.step("from Inbox, Empty trash… asks, then empties", async () => {
      await sidebarTrash.click({ button: "right" });
      await app.getByRole("menuitem", { name: "Empty trash…" }).click();
      await app
        .getByRole("alertdialog", { name: "Empty the trash?" })
        .getByRole("button", { name: "Empty trash" })
        .click();
      await expect(app.getByRole("alertdialog")).toHaveCount(0);
      await sidebarTrash.click({ button: "right" });
      await app.getByRole("menuitem", { name: "Open trash" }).click();
      await expect(app.getByText("Nothing deleted")).toBeVisible();
    });

    await appTest.step("with the trash already empty, the item is dimmed", async () => {
      await sidebarTrash.click({ button: "right" });
      await expect(app.getByRole("menuitem", { name: "Empty trash…" })).toBeDisabled();
      await app.keyboard.press("Escape");
    });

    await appTest.step("with Trash showing, its list empties without leaving it", async () => {
      await app.getByRole("button", { name: /^Inbox/ }).click();
      await quickAdd(app, "swept while watching");
      await deleteRow(app, "swept while watching");
      await openTrash(app);
      await expect(trashRow(app, "swept while watching")).toHaveCount(1);
      await sidebarTrash.click({ button: "right" });
      await app.getByRole("menuitem", { name: "Empty trash…" }).click();
      await app
        .getByRole("alertdialog", { name: "Empty the trash?" })
        .getByRole("button", { name: "Empty trash" })
        .click();
      await expect(app.getByText("Nothing deleted")).toBeVisible();
    });
  }
);
