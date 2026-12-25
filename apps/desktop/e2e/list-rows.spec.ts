import type { Page } from "@playwright/test";

import { type ListDensity, listRowHeight } from "../src/shared/components/listRow";
import { test as appTest, expect, quickAdd, typedDate } from "./fixtures";

const DENSITIES: ListDensity[] = ["compact", "cozy", "spacious"];
const TEXT_SIZES = [1, 1.15, 1.5];

async function openWith(app: Page, density: ListDensity, textScale: number) {
  await app.evaluate(
    ([d, scale]) => {
      localStorage.setItem("pikos:listDensity", JSON.stringify(d));
      localStorage.setItem("pikos:interfaceTextScale", JSON.stringify(scale));
    },
    [density, textScale] as const
  );
  await app.reload();
  await expect(app.locator("[data-row-kind=page]").first()).toBeVisible();
}

appTest(
  "a list row draws as tall as the list expects before drawing it, at every density and text size",
  async ({ app }) => {
    await quickAdd(app, "Plain");
    await quickAdd(app, "Described");
    await app.locator("[data-page-list-item]").filter({ hasText: "Described" }).click();
    await app.getByLabel("Page subtitle").click();
    await app.getByRole("textbox", { name: "Page subtitle" }).fill("A line under the title");
    await app.keyboard.press("Enter");

    for (const textScale of TEXT_SIZES) {
      for (const density of DENSITIES) {
        await openWith(app, density, textScale);
        const heightOf = (title: string) =>
          app
            .locator("[data-row-kind=page]")
            .filter({ hasText: title })
            .evaluate((row) => row.getBoundingClientRect().height);
        const at = `${density} at ${textScale}`;

        const offBy = async (title: string, subtitle?: string) =>
          Math.abs((await heightOf(title)) - listRowHeight(density, textScale, subtitle));

        expect(await offBy("Plain"), at).toBeLessThan(1);
        expect(await offBy("Described", "A line under the title"), at).toBeLessThan(1);
      }
    }
  }
);

appTest("a row's date sits on its title's baseline, at every text size", async ({ app }) => {
  await quickAdd(app, `Dated ${await typedDate(app, 1)} at 3pm`);

  for (const textScale of TEXT_SIZES) {
    await openWith(app, "cozy", textScale);
    const apart = await app
      .locator("[data-page-list-item]")
      .filter({ hasText: "Dated" })
      .evaluate((row) => {
        const baselineOf = (el: Element) => {
          const probe = document.createElement("span");
          probe.style.cssText = "display:inline-block;width:0;height:0";
          el.append(probe);
          const { bottom } = probe.getBoundingClientRect();
          probe.remove();
          return bottom;
        };
        const title = row.querySelector("[data-row-title]")!;
        const date = row.querySelector('[aria-label^="Date: "]')!;
        return Math.abs(baselineOf(title) - baselineOf(date));
      });

    expect(apart, `text at ${textScale}`).toBeLessThan(0.75);
  }
});
