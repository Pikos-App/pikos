// Runtime axe-core audit of the key surfaces, in both themes: zero serious/critical violations.
// Suppressed rules: scrollable-region-focusable (scrollers lack roving tabindex), and
// aria-required-children (the rule wants role=option direct children, but @tanstack/virtual
// wraps each row in a positioning <div>).

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { test as base, expect, mod, quickAdd } from "./fixtures";

const SUPPRESSED_RULES = ["scrollable-region-focusable", "aria-required-children"];

type Theme = "dark" | "light";

// Stored rather than emulated, since Linux hides System and always starts dark.
const appTest = base.extend<{ theme: Theme }>({
  context: async ({ context, theme }, use) => {
    await context.addInitScript((stored) => localStorage.setItem("pikos-theme", stored), theme);
    await use(context);
  },
  theme: ["dark", { option: true }],
});

async function scan(app: Page, label: string, knownRules: string[] = []) {
  // axe reads composited colors, so scanning mid-fade (Radix fade-ins, slow CI) reports
  // transient color-contrast violations. finish() snaps animations to their end state, all but a
  // toast's countdown, whose end dismisses the toast and fades it out under the scan.
  await app.evaluate(() => {
    for (const anim of document.getAnimations()) {
      const target = (anim.effect as KeyframeEffect | null)?.target;
      if (target?.closest("[data-toast-countdown]")) continue;

      try {
        anim.finish();
      } catch {
        // Infinite animations throw on finish(); leave them.
      }
    }
  });

  const results = await new AxeBuilder({ page: app })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"])
    .disableRules([...SUPPRESSED_RULES, ...knownRules])
    // Tailwind's `sr-only` lacks the `clip` axe looks for, so axe flags screen-reader-only text for contrast.
    .exclude(".sr-only")
    .analyze();

  const blocking = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical"
  );

  if (blocking.length > 0) {
    const summary = blocking
      .map(
        (v) =>
          `  • ${v.id} (${v.impact}): ${v.help}\n    ${v.nodes
            .slice(0, 3)
            .map((n) => n.target.join(" "))
            .join("\n    ")}`
      )
      .join("\n");
    throw new Error(`axe found ${blocking.length} blocking violation(s) on ${label}:\n${summary}`);
  }
}

function listRow(app: Page, title: string) {
  return app.locator("[data-page-list-item]").filter({ hasText: title });
}

async function openPage(app: Page, title: string) {
  await listRow(app, title).click();
  await expect(app.getByRole("textbox", { name: "Page content" })).toBeVisible();
}

async function deletePage(app: Page, title: string) {
  await listRow(app, title).click({ button: "right" });
  await app.getByRole("menuitem", { name: "Delete" }).click();
  await expect(app.getByRole("alert", { name: new RegExp(title) })).toBeVisible();
}

for (const theme of ["dark", "light"] as const) {
  appTest.describe(theme, () => {
    appTest.use({ theme });

    appTest("a11y: empty workspace", async ({ app }) => {
      await scan(app, "empty workspace");
    });

    appTest("a11y: page editor", async ({ app }) => {
      await quickAdd(app, "axe scan target");
      await openPage(app, "axe scan target");
      await scan(app, "page editor");
    });

    appTest("a11y: calendar view", async ({ app }) => {
      await quickAdd(app, "calendar scan @today");
      await app.keyboard.press(mod("Mod+Shift+c"));
      await expect(app.getByRole("region", { name: "Week calendar" })).toBeVisible();
      await scan(app, "calendar view");
    });

    appTest("a11y: quick add dialog", async ({ app }) => {
      await app.keyboard.press(mod("Mod+n"));
      await expect(app.getByRole("dialog", { name: "Quick Add" })).toBeVisible();
      await scan(app, "quick add dialog");
    });

    appTest("a11y: search palette", async ({ app }) => {
      await quickAdd(app, "palette scan");
      await app.keyboard.press(mod("Mod+k"));
      await expect(app.getByRole("dialog", { name: "Search pages" })).toBeVisible();
      await app.keyboard.type("palette");
      // Wait for the FTS debounce so results render before the scan.
      await expect(app.getByRole("dialog").getByText("palette scan")).toBeVisible();
      await scan(app, "search palette");
    });

    appTest("a11y: settings dialog", async ({ app }) => {
      await app.keyboard.press(mod("Mod+,"));
      await expect(app.getByRole("region", { name: "Settings" })).toBeVisible();
      await scan(app, "settings dialog");
    });

    appTest("a11y: slash menu", async ({ app }) => {
      await quickAdd(app, "slash menu scan");
      await openPage(app, "slash menu scan");
      await app.getByRole("textbox", { name: "Page content" }).focus();
      await app.keyboard.type("/");
      await expect(app.getByRole("listbox", { name: "Slash commands" })).toBeVisible();
      await scan(app, "slash menu");
    });

    appTest("a11y: byline tags popover", async ({ app }) => {
      await quickAdd(app, "tags popover scan");
      await openPage(app, "tags popover scan");
      await app.getByRole("button", { name: "Tags: none" }).click();
      await expect(app.getByPlaceholder("Add a tag")).toBeVisible();
      await scan(app, "byline tags popover");
    });

    appTest("a11y: date picker", async ({ app }) => {
      await quickAdd(app, "date picker scan today");
      await openPage(app, "date picker scan");
      await app.getByRole("button", { name: /^Scheduled: / }).click();
      await expect(app.getByRole("dialog", { name: "Schedule picker" })).toBeVisible();
      await scan(app, "date picker");
    });

    appTest("a11y: right-click menu", async ({ app }) => {
      await quickAdd(app, "context menu scan");
      await listRow(app, "context menu scan").click({ button: "right" });
      await expect(app.getByRole("menuitem", { name: "Delete" })).toBeVisible();

      const menu = app.getByRole("menu");
      for (const key of ["Tab", "Shift+Tab", "Tab"]) {
        await app.keyboard.press(key);
        await expect
          .poll(() => menu.evaluate((el) => el.contains(document.activeElement)))
          .toBe(true);
      }

      // axe excuses a tabbable window hidden behind an aria-modal dialog but not behind a menu;
      // the Tab presses above prove the menu keeps focus, which is what the rule guards.
      await scan(app, "right-click menu", ["aria-hidden-focus"]);
    });

    appTest("a11y: undo notice", async ({ app }) => {
      await quickAdd(app, "undo notice scan");
      await deletePage(app, "undo notice scan");
      await scan(app, "undo notice");
    });

    appTest("a11y: trash", async ({ app }) => {
      await quickAdd(app, "trash scan");
      await deletePage(app, "trash scan");
      await app.getByRole("button", { exact: true, name: "Trash" }).click();
      await expect(app.getByRole("list", { name: "Deleted pages" })).toContainText("trash scan");
      await scan(app, "trash");
    });
  });
}
