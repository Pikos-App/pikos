import type { Locator, Page } from "@playwright/test";

import { test as appTest, expect, openEditorForPage, quickAdd } from "./fixtures";

async function pasteImage(body: Locator, alt: string, src: string) {
  await body.evaluate((el, html) => {
    const data = new DataTransfer();
    data.setData("text/html", html);
    el.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data })
    );
  }, `<img alt="${alt}" src="${src}">`);
}

/** Opens a page and pastes a 1200 by 800 photo into it. */
async function openPageWithPhoto(app: Page) {
  await quickAdd(app, "Trip notes");
  const body = await openEditorForPage(app, "Trip notes");
  await body.click();

  // The browser's platform hands an image's path straight back as its address, so the test serves it.
  const png = await app.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 800;
    canvas.getContext("2d")!.fillRect(0, 0, 1200, 800);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  await app.route("**/assets/harbour.png", (route) =>
    route.fulfill({ body: Buffer.from(png, "base64"), contentType: "image/png" })
  );
  await pasteImage(body, "Harbour", "/assets/harbour.png");

  const photo = body.getByRole("img", { name: "Harbour" });
  await expect(photo).toBeVisible();
  return { body, photo };
}

/** Which ways the open photo has travelled between its place in the page and the window. */
async function watchTravel(app: Page): Promise<() => Promise<string[]>> {
  await app.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __travel: string[] }).__travel = seen;

    // eslint-disable-next-line @typescript-eslint/unbound-method -- called on the element below
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      const animation = animate.call(this, keyframes, options);
      const isTravel =
        this instanceof HTMLImageElement && JSON.stringify(keyframes).includes("scale(0.");
      if (isTravel) seen.push(String(animation.effect?.getTiming().direction));

      return animation;
    };
  });

  return () => app.evaluate(() => (window as unknown as { __travel: string[] }).__travel);
}

appTest(
  "a photo opens over the window and goes back to its place",
  { tag: ["@EDIT-34"] },
  async ({ app }) => {
    const { body, photo } = await openPageWithPhoto(app);
    const viewer = app.getByRole("dialog", { name: "Harbour" });
    const inPage = await photo.boundingBox();
    const seen = await watchTravel(app);

    await appTest.step("EDIT-34 by its button, closed by Escape", async () => {
      await photo.hover();
      await app.getByRole("button", { name: "Open photo, Harbour" }).click();
      await expect(viewer).toBeVisible();
      await expect
        .poll(async () => (await viewer.getByRole("img").boundingBox())?.width)
        .toBeGreaterThan(inPage!.width);

      await app.keyboard.press("Escape");
      await expect(viewer).toHaveCount(0);
      await expect(photo).toBeVisible();
      expect(await photo.boundingBox()).toEqual(inPage);
      expect(await seen()).toEqual(["normal", "reverse"]);
    });

    await appTest.step("EDIT-34 by a double-click, closed by a click beside it", async () => {
      await photo.dblclick();
      await expect(viewer).toBeVisible();

      await app.mouse.click(8, 400);
      await expect(viewer).toHaveCount(0);
    });

    await appTest.step("EDIT-34 by Space with it selected, closed by Space", async () => {
      await photo.click();
      await expect(viewer).toHaveCount(0);
      await app.keyboard.press("Space");
      await expect(viewer).toBeVisible();

      await app.keyboard.press("Space");
      await expect(viewer).toHaveCount(0);
      await expect(photo).toBeVisible();
      await expect(body).toBeFocused();
    });
  }
);

appTest("a pinch zooms the open photo, and no smaller than whole", async ({ app }) => {
  const { photo } = await openPageWithPhoto(app);
  await photo.dblclick();
  const open = app.getByRole("dialog", { name: "Harbour" }).getByRole("img");
  await expect(open).toBeVisible();
  await open.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const fitted = (await open.boundingBox())!.width;

  async function pinch(scale: number) {
    await open.evaluate((el, by) => {
      const at = { clientX: 600, clientY: 400 };
      for (const type of ["gesturestart", "gesturechange"]) {
        const event = new Event(type, { bubbles: true, cancelable: true });
        el.dispatchEvent(Object.assign(event, at, { scale: type === "gesturestart" ? 1 : by }));
      }
    }, scale);
  }

  await pinch(2);
  expect((await open.boundingBox())!.width).toBeCloseTo(fitted * 2, 0);

  await pinch(0.1);
  expect((await open.boundingBox())!.width).toBeCloseTo(fitted, 0);
});

appTest("a drawing opens as large as the window allows", async ({ app }) => {
  await quickAdd(app, "Floor plan");
  const body = await openEditorForPage(app, "Floor plan");
  await body.click();
  await app.route("**/assets/plan.svg", (route) =>
    route.fulfill({
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40"/></svg>',
      contentType: "image/svg+xml",
    })
  );
  await pasteImage(body, "Plan", "/assets/plan.svg");

  await body.getByRole("img", { name: "Plan" }).dblclick();

  const open = app.getByRole("dialog", { name: "Plan" }).getByRole("img");
  await expect.poll(async () => (await open.boundingBox())?.height).toBeGreaterThan(500);
});
