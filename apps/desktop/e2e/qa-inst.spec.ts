import { test as appTest, bridgeCall, expect, openEditorForPage } from "./fixtures";

appTest.use({ firstRun: true });

appTest(
  "a first launch plants the tutorial and opens its welcome page",
  { tag: ["@INST-05"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "the first-launch path runs against the real writer");
    const startHere = app
      .getByRole("group", { name: "Views and folders" })
      .getByRole("button", { exact: true, name: "Start here" });

    await appTest.step("INST-05 the Start here folder is there, and open", async () => {
      await expect(startHere).toBeVisible();
      await expect(startHere).toHaveAttribute("aria-current", "true");
    });

    await appTest.step("INST-05 the welcome page is open in the editor", async () => {
      await expect(app.getByRole("button", { name: "Page title" })).toHaveText(
        "Welcome to Pikos 👋"
      );
    });

    await appTest.step(
      "INST-05 How it works shows a tag, a priority and its Quick Add line",
      async () => {
        const editor = await openEditorForPage(app, "How it works");

        await expect(app.getByRole("button", { name: "Priority: High" })).toBeVisible();
        await expect(editor).toContainText("How it works #tutorial !high");
      }
    );

    await appTest.step("INST-05 the daily summary has nothing to notify about", async () => {
      expect(await bridgeCall(app, "bridge_daily_summary")).toEqual({ overdue: 0, today: 0 });
    });
  }
);

appTest(
  "a launch the next morning opens on today beside the calendar, not where you left off",
  { tag: ["@INST-09"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "the first-launch path runs against the real writer");
    const views = app.getByRole("group", { name: "Views and folders" });
    await expect(views.getByRole("button", { exact: true, name: "Start here" })).toHaveAttribute(
      "aria-current",
      "true"
    );

    await app.evaluate(() => {
      const fifteenHoursAgo = Date.now() - 15 * 60 * 60 * 1000;
      localStorage.setItem("pikos:lastUsedAt", String(fifteenHoursAgo));
    });
    await app.reload();

    await expect(views.getByRole("button", { name: /^Today/ })).toHaveAttribute(
      "aria-current",
      "true"
    );
    await expect(app.getByRole("region", { name: "Week calendar" })).toBeVisible();
    await expect(app.locator("[data-page-list-item]")).toHaveCount(0);
  }
);
