import type { Locator, Page } from "@playwright/test";

import { test as appTest, bridgeCall, expect, openEditorForPage } from "./fixtures";

appTest.use({ firstRun: true });

/** The narrowest window the app allows, `minWidth` by `minHeight` in tauri.conf.json. */
const SMALLEST_WINDOW = { height: 480, width: 560 };

function firstScreen(app: Page) {
  const views = app.getByRole("group", { name: "Views and folders" });

  return {
    calendar: app.getByRole("region", { name: "Week calendar" }),
    invitation: app.getByRole("heading", { name: "What’s coming up this week?" }),
    startHere: views.getByRole("button", { exact: true, name: "Start here" }),
    today: views.getByRole("button", { name: /^Today/ }),
    tryIt: app.getByRole("button", { name: "Try it" }),
  };
}

/** The words drawn as pills in `scope`, in order. */
function coloured(scope: Locator) {
  return scope.locator("[data-token]").allTextContents();
}

appTest(
  "a first launch opens on today beside the calendar, with one sentence to type",
  { tag: ["@INST-05:3"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "the first-launch path runs against the real writer");
    const { calendar, invitation, startHere, today, tryIt } = firstScreen(app);

    await appTest.step("INST-05 Today is open beside the calendar", async () => {
      await expect(today).toHaveAttribute("aria-current", "true");
      await expect(calendar).toBeVisible();
      await expect(startHere).toBeVisible();
    });

    await appTest.step("INST-05 the example is coloured as Quick Add colours it", async () => {
      await expect(invitation).toBeVisible();
      const example = await coloured(app.locator("body"));
      expect(example).toEqual(["today 3pm", "!high"]);

      await tryIt.click();
      const quickAdd = app.getByRole("dialog", { name: "Quick add" });
      await app.keyboard.type("Call the dentist today 3pm !high");
      await expect.poll(() => coloured(quickAdd)).toEqual(example);
      await app.keyboard.press("Escape");
    });

    await appTest.step("INST-05 the daily summary has nothing to notify about", async () => {
      expect(await bridgeCall(app, "bridge_daily_summary")).toEqual({ overdue: 0, today: 0 });
    });

    await appTest.step(
      "INST-05 closing Quick Add without a page keeps the invitation",
      async () => {
        await tryIt.click();
        await expect(app.getByRole("textbox", { name: "Quick add input" })).toBeFocused();
        await app.keyboard.press("Escape");
        await expect(invitation).toBeVisible();
      }
    );

    await appTest.step("INST-05 the first page added ends it, on whatever day", async () => {
      await tryIt.click();
      await app.keyboard.type("Water the plants tomorrow");
      await app.keyboard.press("Enter");
      await expect(invitation).toBeHidden();
      await expect(app.getByText("Nothing scheduled for today")).toBeVisible();
    });

    await appTest.step(
      "INST-05 How it works shows a tag, a priority and its Quick Add line",
      async () => {
        await startHere.click();
        const editor = await openEditorForPage(app, "How it works");

        await expect(app.getByRole("button", { name: "Priority: High" })).toBeVisible();
        await expect(editor).toContainText("How it works #tutorial !high");
      }
    );
  }
);

appTest(
  "a first launch in the smallest window shows the invitation, then the calendar once a page is added",
  { tag: ["@INST-05:3"] },
  async ({ page, storage }) => {
    appTest.skip(storage !== "bridge", "the first-launch path runs against the real writer");
    const { calendar, invitation, tryIt } = firstScreen(page);
    await page.setViewportSize(SMALLEST_WINDOW);
    await page.goto("/");

    await expect(invitation).toBeInViewport({ ratio: 1 });
    await tryIt.click();
    await page.keyboard.type("Call the dentist today");
    await page.keyboard.press("Enter");

    await expect(tryIt).toBeHidden();
    await expect(calendar.getByRole("button", { name: /Call the dentist/ }).first()).toBeVisible();
  }
);

appTest(
  "a launch that finds pages gets no invitation",
  { tag: ["@INST-05:3"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "the first-launch path runs against the real writer");
    const { calendar, invitation, today } = firstScreen(app);
    await expect(invitation).toBeVisible();

    await app.reload();

    await expect(today).toHaveAttribute("aria-current", "true");
    await expect(calendar).toBeVisible();
    await expect(app.getByText("Nothing scheduled for today")).toBeVisible();
    await expect(invitation).toBeHidden();
  }
);

appTest(
  "a launch the next morning opens on today beside the calendar, not where you left off",
  { tag: ["@INST-09"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "the first-launch path runs against the real writer");
    const { calendar, startHere, today } = firstScreen(app);
    await startHere.click();
    await expect(startHere).toHaveAttribute("aria-current", "true");

    await app.evaluate(() => {
      const fifteenHoursAgo = Date.now() - 15 * 60 * 60 * 1000;
      localStorage.setItem("pikos:lastUsedAt", String(fifteenHoursAgo));
    });
    await app.reload();

    await expect(today).toHaveAttribute("aria-current", "true");
    await expect(calendar).toBeVisible();
    await expect(app.locator("[data-page-list-item]")).toHaveCount(0);
  }
);
