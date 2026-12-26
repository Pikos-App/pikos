import { test as appTest, expect, quickAdd } from "./fixtures";

appTest("widening the window with the list drawer open never draws two lists", async ({ app }) => {
  await quickAdd(app, "Only once");
  await app.setViewportSize({ height: 800, width: 640 });
  await app.getByRole("button", { exact: true, name: "Show sidebar" }).click();
  await expect(app.locator("[data-page-list-item]")).toHaveCount(1);

  await app.evaluate(() => {
    const countRows = () => document.querySelectorAll("[data-page-list-item]").length;
    document.body.dataset["mostRows"] = "0";
    new MutationObserver(() => {
      const most = Math.max(Number(document.body.dataset["mostRows"]), countRows());
      document.body.dataset["mostRows"] = String(most);
    }).observe(document.body, { childList: true, subtree: true });
  });
  await app.setViewportSize({ height: 800, width: 1440 });

  await expect(app.getByRole("button", { name: "Show sidebar" })).toHaveCount(0);
  await expect(app.locator("body")).toHaveAttribute("data-most-rows", "1");
});

appTest("the open list drawer carries the button that closes it", async ({ app }) => {
  await app.setViewportSize({ height: 800, width: 640 });
  await app.getByRole("button", { exact: true, name: "Show sidebar" }).click();

  await app.getByRole("button", { exact: true, name: "Hide sidebar" }).click();

  await expect(app.getByRole("heading", { name: "Today" })).toHaveCount(0);
  await expect(app.getByRole("button", { exact: true, name: "Show sidebar" })).toBeVisible();
});
