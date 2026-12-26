import { expect } from "@playwright/test";

import { test as appTest, framesDrawn, mod, quickAdd } from "./fixtures";

appTest("find in page highlights matches", { tag: ["@EDIT-10:3"] }, async ({ app }) => {
  await quickAdd(app, "search test page");

  await app.locator("[data-page-list-item]").getByText("search test page").click();
  const editor = app.getByRole("textbox", { name: "Page content" });
  await editor.click();
  await app.keyboard.type("The quick brown fox jumps over the lazy fox");

  await app.keyboard.press(mod("Mod+f"));

  const findInput = app.getByPlaceholder("Find…");
  await expect(findInput).toBeVisible();
  await expect(findInput).toBeFocused();

  await findInput.fill("fox");

  await expect(app.getByText("1 of 2")).toBeVisible();

  const highlights = editor.locator(".find-match");
  await expect(highlights).toHaveCount(2);

  const activeHighlight = editor.locator(".find-match-active");
  await expect(activeHighlight).toHaveCount(1);

  await app.keyboard.press("Enter");
  await expect(app.getByText("2 of 2")).toBeVisible();

  await app.keyboard.press("Shift+Enter");
  await expect(app.getByText("1 of 2")).toBeVisible();

  await app.keyboard.press("Escape");
  await expect(findInput).not.toBeVisible();
  await expect(editor.locator(".find-match")).toHaveCount(0);
});

appTest(
  "find in page shows zero matches, in a bar clear of the window's edge",
  { tag: ["@EDIT-10:3"] },
  async ({ app }) => {
    await quickAdd(app, "empty search page");

    await app.locator("[data-page-list-item]").getByText("empty search page").click();
    const editor = app.getByRole("textbox", { name: "Page content" });
    await editor.click();
    await app.keyboard.type("Hello world");

    await app.keyboard.press(mod("Mod+f"));
    const findInput = app.getByPlaceholder("Find…");
    await findInput.fill("xyz");

    await expect(app.getByText("0 of 0")).toBeVisible();
    await expect(editor.locator(".find-match")).toHaveCount(0);

    const gapToEdge = await findInput
      .locator("..")
      .evaluate((el) => window.innerWidth - el.getBoundingClientRect().right);
    expect(gapToEdge).toBeGreaterThanOrEqual(8);
  }
);

appTest(
  "on a long page scrolled to its middle, find highlights the matches on screen @mock-only",
  async ({ app }) => {
    await app.goto("/?seedPages=2&bodyWords=20000&bodyShape=log");
    await app.getByLabel("Seeded page 1", { exact: true }).click();
    const editor = app.locator('[aria-label="Page content"][data-page-id="seed-1"]');
    await expect(editor).not.toHaveAttribute("aria-busy", "true", { timeout: 30_000 });
    await editor.locator(":scope > p").first().click();

    await app.keyboard.press(mod("Mod+f"));
    await app.getByPlaceholder("Find…").fill("the");
    await expect(app.getByText(/^1 of [1-9]/)).toBeVisible();
    await editor.evaluate((el) => {
      let scroller = el.parentElement;
      while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
        scroller = scroller.parentElement;
      }
      scroller?.scrollTo({ top: scroller.scrollHeight / 2 });
    });

    await expect
      .poll(() =>
        editor.evaluate((el) => {
          const screen = { bottom: window.innerHeight, top: 0 };
          return [...el.querySelectorAll(".find-match")].filter((match) => {
            const box = match.getBoundingClientRect();
            return box.top >= screen.top && box.bottom <= screen.bottom;
          }).length;
        })
      )
      .toBeGreaterThan(10);
  }
);

appTest("find in page prefills selected text", { tag: ["@EDIT-10:3"] }, async ({ app }) => {
  await quickAdd(app, "prefill test page");

  await app.locator("[data-page-list-item]").getByText("prefill test page").click();
  const editor = app.getByRole("textbox", { name: "Page content" });
  await editor.click();
  await app.keyboard.type("hello world");

  for (let i = 0; i < 5; i++) await app.keyboard.press("Shift+ArrowLeft");
  await expect.poll(() => app.evaluate(() => getSelection()?.toString())).toBe("world");
  // The browser tells the editor of a new selection a task after making it.
  await framesDrawn(app, 2);

  await app.keyboard.press(mod("Mod+f"));
  const findInput = app.getByPlaceholder("Find…");
  await expect(findInput).toHaveValue("world");
  await expect(app.getByText("1 of 1")).toBeVisible();
});
