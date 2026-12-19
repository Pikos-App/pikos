import type { Locator, Page } from "@playwright/test";

import { test as appTest, expect, mod, quickAdd, seedSynced, sidebarCalendarRow } from "./fixtures";

const VAULT = {
  files: [{ content: "Quarterly planning notes.", path: "Projects/Q3 plan.md" }],
  path: "/tmp/pikos-e2e-vault",
};

appTest(
  "a page is created, scheduled and completed with the keyboard alone",
  { tag: ["@A11Y-01"] },
  async ({ app }) => {
    const title = "Renew the passport";
    const row = app.locator("[data-page-list-item]").filter({ hasText: title });
    const quickAddDialog = app.getByRole("dialog", { name: "Quick Add" });

    await appTest.step("A11Y-01 Quick Add creates it for today and opens it", async () => {
      await app.keyboard.press(mod("Mod+n"));
      await expect(quickAddDialog).toBeVisible();
      await app.keyboard.type(title);
      await app.keyboard.press(mod("Mod+t"));
      await app.keyboard.press("Shift+Enter");
      await expect(quickAddDialog).not.toBeVisible();
      await expect(app.getByRole("button", { name: /^Scheduled: Today/ })).toBeVisible();
    });

    await appTest.step("A11Y-01 Escape leaves the editor and Space completes it", async () => {
      await app.keyboard.press("Escape");
      await app.keyboard.press("Space");
      await expect(app.getByRole("button", { exact: true, name: "Reopen" })).toBeVisible();
      await expect(row).toHaveCount(0);
    });
  }
);

/** The key that steps through every control. macOS skips buttons on a bare Tab unless Full
 *  Keyboard Access is on, and Option-Tab is its way to reach them. */
const NEXT_CONTROL = process.platform === "darwin" ? "Alt+Tab" : "Tab";

/** Where focus is: on an element inside `surface` that draws a ring or outline, on one that
 *  doesn't, outside it, or out of the page, naming the element for a failure. Stepping past the
 *  last control of a surface that isn't a dialog leaves for the browser's own toolbar, which is
 *  the browser's and not a leak into the app behind. */
async function focusPlace(surface: Locator): Promise<string> {
  return surface.evaluate((root) => {
    if (!document.hasFocus()) return "browser";

    const el = document.activeElement;
    const name = `${el?.tagName} "${el?.getAttribute("aria-label") ?? el?.textContent?.trim()}"`;
    const isInside = el instanceof HTMLElement && root.contains(el);
    if (!isInside) return `outside: ${name}`;

    const style = getComputedStyle(el);
    const hasOutline = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
    const hasRing = style.boxShadow !== "none";
    const isSeen = el.matches(":focus-visible") && (hasOutline || hasRing);
    return isSeen ? "shown" : `unseen: ${name}`;
  });
}

/** Steps round `surface` and back, and expects every stop in the app to be inside it and seen. */
async function expectFocusHeldIn(app: Page, surface: Locator) {
  await expect.poll(() => focusPlace(surface)).not.toMatch(/^outside/);

  const back = `Shift+${NEXT_CONTROL}`;
  for (const key of [NEXT_CONTROL, NEXT_CONTROL, NEXT_CONTROL, NEXT_CONTROL, back, back]) {
    await app.keyboard.press(key);
    await expect.poll(() => focusPlace(surface)).toMatch(/^(shown|browser)$/);
  }
}

/** Opens `surface` from `trigger` with `openKey`, holds focus inside it, closes it with Escape
 *  and expects focus back on `returnTo`. `steppedTo` lands on the trigger by stepping off it and
 *  back, as a keyboard user arrives, for a surface that focuses a control from script: WebKit
 *  rings that only when the trigger was reached from the keyboard. */
async function expectDialogFocus(
  app: Page,
  trigger: Locator,
  surface: Locator,
  {
    openKey = "Enter",
    returnTo = trigger,
    steppedTo = false,
  }: { openKey?: string; returnTo?: Locator; steppedTo?: boolean } = {}
) {
  await trigger.focus();
  if (steppedTo) {
    await app.keyboard.press(`Shift+${NEXT_CONTROL}`);
    await app.keyboard.press(NEXT_CONTROL);
    await expect(trigger).toBeFocused();
  }
  await app.keyboard.press(openKey);
  await expect(surface).toBeVisible();
  await expectFocusHeldIn(app, surface);
  await app.keyboard.press("Escape");
  await expect(surface).toHaveCount(0);
  await expect(returnTo).toBeFocused();
}

async function openSettingsPanel(app: Page, panel: string) {
  await app.getByRole("button", { exact: true, name: "Settings" }).click();
  await app.getByRole("button", { exact: true, name: panel }).click();
}

async function closeSettings(app: Page) {
  await app.keyboard.press("Escape");
  await expect(app.getByRole("region", { name: "Settings" })).toHaveCount(0);
}

async function openCalendarFolder(app: Page, name: string) {
  await sidebarCalendarRow(app.getByRole("group", { name: "Views and folders" }), name).click();
}

appTest(
  "every dialog and picker keeps a visible focus inside it and hands it back on close",
  { tag: ["@A11Y-04"] },
  async ({ app }) => {
    await seedSynced(app);
    const accountActions = app.getByRole("button", { name: /^Account actions for/ }).first();

    await appTest.step("A11Y-04 import preview takes focus and gives it back", async () => {
      await app.evaluate((vault) => {
        (window as unknown as Record<string, unknown>)["__PIKOS_TEST_VAULT__"] = vault;
      }, VAULT);
      await openSettingsPanel(app, "Your data");
      const selectFolder = app.getByRole("button", { name: /Select folder/ });
      await selectFolder.focus();
      await app.keyboard.press("Enter");
      await expect(app.getByRole("heading", { name: "Import preview" })).toBeVisible();
      await expectFocusHeldIn(app, app.getByRole("region", { name: "Settings" }));
      await app.getByRole("button", { name: "Cancel import" }).focus();
      await app.keyboard.press("Enter");
      await expect(app.getByRole("heading", { name: "Import preview" })).toHaveCount(0);
      await expect(selectFolder).toBeFocused();
      await closeSettings(app);
    });

    await appTest.step("A11Y-04 Add account", async () => {
      await openSettingsPanel(app, "Calendar accounts");
      await expectDialogFocus(
        app,
        app.getByRole("button", { name: "Add account…" }),
        app.getByRole("dialog", { name: "Add calendar account" })
      );
    });

    await appTest.step("A11Y-04 Reconnect", async () => {
      await accountActions.focus();
      await app.keyboard.press("Enter");
      const item = app.getByRole("menuitem", { name: "Reconnect…" });
      await expectDialogFocus(app, item, app.getByRole("dialog", { name: /^Reconnect / }), {
        returnTo: accountActions,
      });
    });

    await appTest.step("A11Y-04 Disconnect confirm", async () => {
      await accountActions.focus();
      await app.keyboard.press("Enter");
      const item = app.getByRole("menuitem", { name: "Disconnect" });
      await expectDialogFocus(app, item, app.getByRole("alertdialog", { name: /Disconnect/ }), {
        returnTo: accountActions,
      });
      await closeSettings(app);
    });

    await appTest.step("A11Y-04 the recurring gap dialog", async () => {
      await openCalendarFolder(app, "Work");
      const head = app
        .locator("[data-page-list-item]")
        .filter({ hasText: "Release countdown" })
        .getByRole("checkbox", { name: /^Complete / });
      await expectDialogFocus(
        app,
        head,
        app.getByRole("dialog", { name: /^Complete “Release countdown” for/ }),
        { openKey: "Space" }
      );
    });

    await appTest.step("A11Y-04 the schedule and folder pickers", async () => {
      await quickAdd(app, "Book the venue");
      await app.getByRole("button", { name: /^Inbox/ }).click();
      await app.locator("[data-page-list-item]").filter({ hasText: "Book the venue" }).click();
      await expectDialogFocus(
        app,
        app.getByRole("button", { name: "Set schedule" }),
        app.getByRole("dialog", { name: "Schedule picker" })
      );
      await expectDialogFocus(
        app,
        app.getByRole("button", { name: /^Folder: / }),
        app.getByRole("dialog")
      );
    });

    await appTest.step("A11Y-04 Restore confirm", async () => {
      await openCalendarFolder(app, "Personal");
      const review = app
        .locator("[data-page-list-item]")
        .filter({ hasText: "Design review (LA team)" });
      await review.click({ button: "right" });
      await app.getByRole("menuitem", { name: "Delete" }).click();
      await expect(review).toHaveCount(0);
      await app.getByRole("button", { exact: true, name: "Trash" }).click();
      await expectDialogFocus(
        app,
        app.getByRole("button", { name: "Restore Design review (LA team)" }),
        app.getByRole("alertdialog", { name: "Restore “Design review (LA team)”?" }),
        { steppedTo: true }
      );
    });
  }
);
