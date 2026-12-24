import { expect } from "@playwright/test";

import { test as appTest, mod, quickAdd } from "./fixtures";

appTest("search pages via Cmd+K @smoke", async ({ app }) => {
  await quickAdd(app, "alpha project");
  await quickAdd(app, "beta report");
  await quickAdd(app, "gamma notes");

  await app.keyboard.press(mod("Mod+k"));
  const dialog = app.getByRole("dialog", { name: "Search pages" });
  await expect(dialog).toBeVisible();

  await app.keyboard.type("beta");

  await expect(dialog.getByText("beta report")).toBeVisible();
  await expect(dialog.getByText("alpha project")).not.toBeVisible();

  await app.keyboard.press("Enter");

  await expect(dialog).not.toBeVisible();
  await expect(app.locator("[data-page-list-item][data-active='true']")).toContainText(
    "beta report"
  );
});

// A workspace with no opened pages has no recent-pages list, so the palette falls back to the "No recent
// pages" empty state; a crash in the recent-list branch would leave it blank.

appTest(
  "Cmd+K on fresh boot shows 'No recent pages' empty state",
  { tag: ["@SRCH-02:3"] },
  async ({ app }) => {
    await app.keyboard.press(mod("Mod+k"));
    const dialog = app.getByRole("dialog", { name: "Search pages" });
    await expect(dialog).toBeVisible();

    await expect(dialog.getByText("No recent pages")).toBeVisible();
  }
);

// Enter commits the highlighted item, not the first one. This pins that ArrowDown moves the highlight
// off the default, not which page bm25 ranks first.

appTest("Cmd+K arrow keys move highlight; Enter opens the highlighted result", async ({ app }) => {
  await quickAdd(app, "alpha first");
  await quickAdd(app, "alpha second");
  await quickAdd(app, "alpha third");

  await app.keyboard.press(mod("Mod+k"));
  const dialog = app.getByRole("dialog", { name: "Search pages" });
  await expect(dialog).toBeVisible();
  await app.keyboard.type("alpha");
  await expect(dialog.getByText("alpha first", { exact: true })).toBeVisible();
  await expect(dialog.getByText("alpha second", { exact: true })).toBeVisible();
  await expect(dialog.getByText("alpha third", { exact: true })).toBeVisible();
  await app.keyboard.press("Enter");
  await expect(dialog).not.toBeVisible();

  const firstOpened =
    (await app.locator("[data-page-list-item][data-active='true']").textContent())?.trim() ?? "";
  expect(firstOpened).toMatch(/^alpha /);

  // Pass 2: ArrowDown twice, then Enter, must open a different page than pass 1.
  await app.keyboard.press(mod("Mod+k"));
  await expect(dialog).toBeVisible();
  await app.keyboard.type("alpha");
  await expect(dialog.getByText("alpha first", { exact: true })).toBeVisible();
  await app.keyboard.press("ArrowDown");
  await app.keyboard.press("ArrowDown");
  await app.keyboard.press("Enter");
  await expect(dialog).not.toBeVisible();

  const secondOpened =
    (await app.locator("[data-page-list-item][data-active='true']").textContent())?.trim() ?? "";
  expect(secondOpened).toMatch(/^alpha /);
  expect(secondOpened).not.toBe(firstOpened);
});

// FTS5's default tokenizer treats whitespace as an implicit AND, so a second token drops anything lacking
// both. Guards against the palette quoting or escaping the raw query into substring or OR matches.

appTest("Cmd+K multi-token query narrows to pages containing all tokens", async ({ app }) => {
  await quickAdd(app, "wallet report");
  await quickAdd(app, "wallet drift");
  await quickAdd(app, "wallet drift compass");

  await app.keyboard.press(mod("Mod+k"));
  const dialog = app.getByRole("dialog", { name: "Search pages" });
  await expect(dialog).toBeVisible();

  // By row name: highlighting splits a title into pieces, so its text isn't one node.
  const result = (title: string) => dialog.getByRole("button", { exact: true, name: title });

  await app.keyboard.type("wallet");
  await expect(result("wallet report")).toBeVisible();
  await expect(result("wallet drift")).toBeVisible();
  await expect(result("wallet drift compass")).toBeVisible();

  await app.keyboard.type(" drift");
  await expect(result("wallet drift")).toBeVisible();
  await expect(result("wallet drift compass")).toBeVisible();
  await expect(result("wallet report")).not.toBeVisible();
});

// A query carrying `tag:` / `is:` / `priority:` / `due:` / `folder:` leaves the FTS5 path and becomes a
// structured listPages filter: it narrows by metadata the index can't express, and mixed with free text
// narrows by both.

appTest("Cmd+K tag: operator narrows to tagged pages", async ({ app }) => {
  await quickAdd(app, "alpha report #ledger");
  await quickAdd(app, "beta report");

  await app.keyboard.press(mod("Mod+k"));
  const dialog = app.getByRole("dialog", { name: "Search pages" });
  await expect(dialog).toBeVisible();

  await app.keyboard.type("tag:ledger");

  await expect(dialog.getByText("alpha report", { exact: true })).toBeVisible();
  await expect(dialog.getByText("beta report", { exact: true })).not.toBeVisible();
});

appTest("Cmd+K mixes an operator with free text", async ({ app }) => {
  await quickAdd(app, "alpha compass #ledger");
  await quickAdd(app, "beta compass #ledger");

  await app.keyboard.press(mod("Mod+k"));
  const dialog = app.getByRole("dialog", { name: "Search pages" });
  await expect(dialog).toBeVisible();

  // Both pages carry the tag; only one carries the word.
  await app.keyboard.type("tag:ledger alpha");

  await expect(dialog.getByText("alpha compass", { exact: true })).toBeVisible();
  await expect(dialog.getByText("beta compass", { exact: true })).not.toBeVisible();
});

// `is:done` shows completed pages without "Show completed" pressed, and the toggle says so rather than
// offering to hide what the operator asked for.

appTest("Cmd+K is:done surfaces completed pages without the toggle", async ({ app }) => {
  await quickAdd(app, "wallet archived");
  await quickAdd(app, "wallet active");

  const pageItem = app.locator("[data-page-list-item]").filter({ hasText: "wallet archived" });
  await pageItem.getByRole("checkbox", { name: /^Complete / }).click();
  await expect(pageItem).not.toBeVisible();

  await app.keyboard.press(mod("Mod+k"));
  const dialog = app.getByRole("dialog", { name: "Search pages" });
  await expect(dialog).toBeVisible();

  await app.keyboard.type("is:done wallet");

  await expect(dialog.getByText("wallet archived", { exact: true })).toBeVisible();
  await expect(dialog.getByText("wallet active", { exact: true })).not.toBeVisible();
  await expect(dialog.getByText("Showing completed: is:done")).toBeVisible();
});

// A leading ">" turns the palette into the command list from the keyboard registry. It works on the first
// character; the two-character floor belongs to the search index, not the palette.

appTest("Cmd+K > lists commands and Enter runs the highlighted one", async ({ app }) => {
  await app.keyboard.press(mod("Mod+k"));
  const dialog = app.getByRole("dialog", { name: "Search pages" });
  await expect(dialog).toBeVisible();

  await app.keyboard.type(">");
  await expect(dialog.getByRole("button", { name: /New page/ })).toBeVisible();

  await app.keyboard.type("keyboard");
  const command = dialog.getByRole("button", { name: /Keyboard shortcuts/ });
  await expect(command).toBeVisible();
  await expect(dialog.getByRole("button", { name: /New page/ })).not.toBeVisible();

  await app.keyboard.press("Enter");

  await expect(dialog).not.toBeVisible();
  await expect(app.getByRole("heading", { name: "Keyboard shortcuts" })).toBeVisible();
});

// Cmd+Shift+K opens straight into command mode. Radix's focus scope selects an input's contents on autofocus,
// so the first keystroke replaced the prefix and the palette fell back to searching pages.

appTest("Cmd+Shift+K opens in command mode and typing keeps the prefix", async ({ app }) => {
  await app.keyboard.press(mod("Mod+Shift+k"));
  const dialog = app.getByRole("dialog", { name: "Search pages" });
  await expect(dialog).toBeVisible();

  const input = dialog.getByRole("textbox");
  await expect(input).toHaveValue("> ");
  await expect(dialog.getByRole("button", { name: /New page/ })).toBeVisible();

  await app.keyboard.type("keyboard");
  await expect(input).toHaveValue("> keyboard");
  await expect(dialog.getByRole("button", { name: /Keyboard shortcuts/ })).toBeVisible();
});

// The shortcuts settings page is rendered from the same registry the command
// list reads, so a labelled binding shows up in both.

appTest("shortcuts settings lists registry-registered shortcuts", async ({ app }) => {
  await app.keyboard.press(mod("Mod+/"));

  await expect(app.getByRole("heading", { name: "Keyboard shortcuts" })).toBeVisible();
  await expect(app.getByText("New page", { exact: true })).toBeVisible();
  await expect(app.getByText("Hide sidebar", { exact: true })).toBeVisible();
  await expect(app.getByText("Bold", { exact: true })).toBeVisible();
});

appTest(
  "a result found in a page's body opens it with Find holding the words, at the first match",
  async ({ app }) => {
    const lines = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of the delivery notes`);
    await quickAdd(app, "Order the frame");
    await quickAdd(app, "Something else");
    await app.locator("[data-page-list-item]").filter({ hasText: "Order the frame" }).click();
    const body = app.getByRole("textbox", { name: "Page content" });
    await body.click();
    await app.keyboard.type([...lines, "Coupon: check RetailMeNot first"].join("\n"));
    await app.locator("[data-page-list-item]").filter({ hasText: "Something else" }).click();

    await app.keyboard.press(mod("Mod+k"));
    const dialog = app.getByRole("dialog", { name: "Search pages" });
    await app.keyboard.type("retailmenot");
    await expect(dialog.getByText("Order the frame")).toBeVisible();
    await app.keyboard.press("Enter");

    const find = app.getByPlaceholder("Find…");
    await expect(find).toHaveValue("retailmenot");
    await expect(find).toBeFocused();
    await expect(app.getByText("1 of 1")).toBeVisible();
    const match = body.locator(".find-match-active");
    await expect(match).toHaveText("RetailMeNot");
    await expect(match).toBeInViewport();
    await expect(match).toHaveClass(/find-match-flash/);

    await app.keyboard.press("Escape");
    await expect(find).toHaveCount(0);
    await expect(body.locator(".find-match")).toHaveCount(0);

    // The page is already open now, so the result switches nothing.
    await app.keyboard.press(mod("Mod+k"));
    await dialog.getByPlaceholder("Search pages").fill("retailmenot");
    await expect(dialog.getByText("Order the frame")).toBeVisible();
    await app.keyboard.press("Enter");
    await expect(find).toHaveValue("retailmenot");
    await expect(find).toBeFocused();
    await expect(match).toHaveText("RetailMeNot");
  }
);

appTest("a result matched by its title opens without Find", async ({ app }) => {
  await quickAdd(app, "Order the frame");
  await quickAdd(app, "Something else");

  await app.keyboard.press(mod("Mod+k"));
  const dialog = app.getByRole("dialog", { name: "Search pages" });
  await app.keyboard.type("frame");
  await expect(dialog.getByText("Order the frame")).toBeVisible();
  await app.keyboard.press("Enter");

  await expect(app.locator("[data-page-list-item][data-active='true']")).toContainText(
    "Order the frame"
  );
  await expect(app.getByPlaceholder("Find…")).toHaveCount(0);
});
