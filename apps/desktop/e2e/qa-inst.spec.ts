import type { Locator, Page } from "@playwright/test";

import {
  test as appTest,
  bridgeCall,
  expect,
  openEditorForPage,
  sidebarRow,
  typedDate,
} from "./fixtures";

appTest.use({ firstRun: true });

/** The narrowest window the app allows, `minWidth` by `minHeight` in tauri.conf.json. */
const SMALLEST_WINDOW = { height: 480, width: 560 };

function firstScreen(app: Page) {
  const views = app.getByRole("group", { name: "Views and folders" });

  return {
    addPage: app.getByRole("button", { name: "Add a page" }),
    calendar: app.getByRole("region", { name: "Week calendar" }),
    connectCalendar: app.getByRole("button", { name: "Connect a calendar" }),
    invitation: app.getByText("What’s coming up this week?"),
    startHere: sidebarRow(views, "Start here"),
    today: views.getByRole("button", { name: /^Today/ }),
  };
}

/** The words drawn as pills in `scope`, in order. */
function coloured(scope: Locator) {
  return scope.locator("[data-token]").allTextContents();
}

appTest(
  "a first launch opens on today beside the calendar, with one sentence to type",
  { tag: ["@INST-05:5"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "the first-launch path runs against the real writer");
    const { addPage, calendar, invitation, startHere, today } = firstScreen(app);

    await appTest.step("INST-05 Today is open beside the calendar", async () => {
      await expect(today).toHaveAttribute("aria-current", "true");
      await expect(calendar).toBeVisible();
      await expect(startHere).toBeVisible();
    });

    await appTest.step(
      "INST-05 the example is plain, and Quick Add colours it once typed",
      async () => {
        await expect(invitation).toBeVisible();
        await expect(app.getByText("Try “Call the dentist today 3pm”")).toBeVisible();
        expect(await coloured(app.locator("body"))).toEqual([]);

        await addPage.click();
        const quickAdd = app.getByRole("dialog", { name: "Quick Add" });
        await app.keyboard.type("Call the dentist today 3pm");
        await expect.poll(() => coloured(quickAdd)).toEqual(["today 3pm"]);
        await app.keyboard.press("Escape");
      }
    );

    await appTest.step("INST-05 the daily summary has nothing to notify about", async () => {
      expect(await bridgeCall(app, "bridge_daily_summary")).toEqual({ overdue: 0, today: 0 });
    });

    await appTest.step(
      "INST-05 closing Quick Add without a page keeps the invitation",
      async () => {
        await addPage.click();
        await expect(app.getByRole("textbox", { name: "Quick Add input" })).toBeFocused();
        await app.keyboard.press("Escape");
        await expect(invitation).toBeVisible();
      }
    );

    await appTest.step("INST-05 the first page added ends it, on whatever day", async () => {
      await addPage.click();
      await app.keyboard.type(`Water the plants ${await typedDate(app, 1)}`);
      await app.keyboard.press("Enter");
      await expect(invitation).toBeHidden();
      await expect(app.getByText("Nothing scheduled for today")).toBeVisible();
    });

    await appTest.step("INST-05 a starter page's link opens the page it names", async () => {
      await startHere.click();
      const editor = await openEditorForPage(app, "Link this page to another");
      await editor.getByRole("button", { name: "Welcome to Pikos" }).click();

      await expect(editor).toContainText("Your pages stay on this device");
    });
  }
);

appTest(
  "a first launch in the smallest window shows the invitation, then the calendar once a page is added",
  { tag: ["@INST-05:5"] },
  async ({ page, storage }) => {
    appTest.skip(storage !== "bridge", "the first-launch path runs against the real writer");
    const { addPage, calendar, connectCalendar, invitation } = firstScreen(page);
    await page.setViewportSize(SMALLEST_WINDOW);
    await page.goto("/");

    await expect(invitation).toBeInViewport({ ratio: 1 });
    await expect(connectCalendar).toBeInViewport({ ratio: 1 });
    const button = (await addPage.boundingBox())!;
    const offer = (await connectCalendar.boundingBox())!;
    expect(offer.y).toBeGreaterThan(button.y + button.height);
    await addPage.click();
    await page.keyboard.type("Call the dentist today");
    await page.keyboard.press("Enter");

    await expect(addPage).toBeHidden();
    await expect(calendar.getByRole("button", { name: /Call the dentist/ }).first()).toBeVisible();
  }
);

appTest(
  "a calendar and an import are each two clicks from a first launch, and the import offer ends with one",
  { tag: ["@INST-05:5"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "the first-launch path runs against the real writer");
    const { connectCalendar, invitation, startHere, today } = firstScreen(app);
    const connectOffer = app.getByRole("button", { name: "Connect your calendar" });
    const importOffer = app.getByRole("button", { name: "Import your notes and tasks" });
    const settings = app.getByRole("region", { name: "Settings" });

    await appTest.step("INST-05 the first screen leads to connecting a calendar", async () => {
      await expect(invitation).toBeVisible();
      await connectCalendar.click();
      await expect(settings.getByRole("button", { name: "Add account…" })).toBeVisible();
      await app.keyboard.press("Escape");
    });

    await appTest.step("INST-05 Start here leads to an import", async () => {
      await startHere.click();
      await expect(connectOffer).toBeVisible();
      await app.evaluate(() => {
        (window as unknown as Record<string, unknown>)["__PIKOS_TEST_VAULT__"] = {
          files: [{ content: "Ring the supplier.", path: "Work/Followups.md" }],
          path: "/tmp/pikos-e2e-vault",
        };
      });
      await importOffer.click();
      await settings.getByRole("button", { name: "Select folder…" }).click();
      await settings.getByRole("button", { name: /^Import 1 page/ }).click();
      await expect(settings.getByText("Imported 1 page into 1 folder")).toBeVisible();
      await app.keyboard.press("Escape");
      await expect(settings).toBeHidden();
    });

    await appTest.step("INST-05 a list taller than the window pushes the offers down", async () => {
      await startHere.click();
      const completed = app.getByRole("button", { exact: true, name: "Completed" });
      const gap = async () => {
        const above = (await completed.boundingBox())!;
        const below = (await connectOffer.boundingBox())!;

        return below.y - (above.y + above.height);
      };
      const roomyGap = await gap();
      const wide = app.viewportSize()!;
      await app.setViewportSize({ height: SMALLEST_WINDOW.height, width: wide.width });
      await expect.poll(gap).toBeCloseTo(roomyGap, 0);
      await app.setViewportSize(wide);
    });

    await appTest.step("INST-05 the import offer is gone, and stays gone", async () => {
      await startHere.click();
      await expect(connectOffer).toBeVisible();
      await expect(importOffer).toBeHidden();

      await app.reload();
      await expect(connectOffer).toBeVisible();
      await expect(importOffer).toBeHidden();

      await today.click();
      await expect(app.getByText("Nothing scheduled for today")).toBeVisible();
      await expect(connectCalendar).toBeHidden();
    });
  }
);

appTest(
  "a launch that finds pages gets no invitation",
  { tag: ["@INST-05:5"] },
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

appTest(
  "starter pages left alone lose their date once their day has passed, and stay in Start here",
  { tag: ["@INST-05:5"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "the first-launch path runs against the real writer");
    const { startHere } = firstScreen(app);
    const pages = await bridgeCall<{ id: string; scheduledStart: string | null; title: string }[]>(
      app,
      "list_pages",
      { filter: null }
    );
    const dated = pages.filter((page) => page.scheduledStart);
    expect(dated.map((page) => page.title).sort()).toEqual([
      "Link this page to another",
      "Welcome to Pikos",
    ]);
    for (const { id } of dated) {
      const [schedule] = await bridgeCall<{ id: string }[]>(app, "list_page_schedules", {
        pageId: id,
      });
      await bridgeCall(app, "update_page_schedule", {
        id: schedule!.id,
        updates: { scheduledEnd: "2020-01-02T09:30:00", scheduledStart: "2020-01-02T09:00:00" },
      });
    }
    await bridgeCall(app, "record_first_run_seed");

    await app.reload();

    await expect(app.getByText("Nothing scheduled for today")).toBeVisible();
    await expect(app.getByText("Overdue")).toHaveCount(0);
    await startHere.click();
    await expect(app.getByRole("link", { exact: true, name: "Welcome to Pikos" })).toBeVisible();
  }
);
