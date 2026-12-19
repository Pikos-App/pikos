// The list's motion after a tick (PKOS-0260): a tick by Space animates exactly as a click, and every
// tick in a fast run plays in full from where things are, never queued, skipped or shortened.

import type { Locator, Page } from "@playwright/test";

import {
  test as appTest,
  centreInView,
  expect,
  mod,
  openCalendarMode,
  openEditorForPage,
  quickAdd,
} from "./fixtures";

interface SeenAnimation {
  kind: "copy" | "glide";
  delay: number;
  duration: number;
  /** The row's key, for a glide. */
  row: string | null;
}

/** Records, each frame, every scripted animation running on a ticked row's copy or on a row of the list. */
async function watchMotion(app: Page) {
  await app.evaluate(() => {
    const seen: SeenAnimation[] = [];
    const known = new WeakSet<Animation>();
    (window as unknown as { __motion: SeenAnimation[] }).__motion = seen;

    function frame() {
      for (const animation of document.getAnimations()) {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        const isScripted = !(
          animation instanceof CSSAnimation || animation instanceof CSSTransition
        );
        if (!(target instanceof HTMLElement) || !isScripted || known.has(animation)) continue;

        const kind = target.hasAttribute("data-tick-copy")
          ? "copy"
          : target.hasAttribute("data-row-key")
            ? "glide"
            : null;
        if (!kind) continue;
        known.add(animation);
        const timing = animation.effect?.getTiming();
        seen.push({
          delay: Number(timing?.delay ?? 0),
          duration: Number(timing?.duration ?? 0),
          kind,
          row: target.getAttribute("data-row-key"),
        });
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
}

function seenMotion(app: Page): Promise<SeenAnimation[]> {
  return app.evaluate(() => (window as unknown as { __motion: SeenAnimation[] }).__motion);
}

async function count(app: Page, kind: SeenAnimation["kind"]) {
  return (await seenMotion(app)).filter((a) => a.kind === kind).length;
}

function row(app: Page, title: string) {
  return app.locator("[data-page-list-item]").filter({ hasText: title });
}

appTest("a tick by Space leaves and glides as a tick by click does", async ({ app }) => {
  for (const title of ["tick-a", "tick-b", "tick-c", "tick-d"]) await quickAdd(app, title);
  await watchMotion(app);

  await app.getByRole("checkbox", { name: "Complete tick-a" }).click();
  await expect(row(app, "tick-a")).toHaveCount(0);
  await expect.poll(() => count(app, "copy")).toBe(1);
  const glidesAfterClick = await count(app, "glide");
  expect(glidesAfterClick).toBeGreaterThan(0);

  await row(app, "tick-b").click();
  await app.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await app.keyboard.press("Space");
  await expect(row(app, "tick-b")).toHaveCount(0);
  await expect.poll(() => count(app, "copy")).toBe(2);
  await expect.poll(() => count(app, "glide")).toBeGreaterThan(glidesAfterClick);

  const [byClick, bySpace] = (await seenMotion(app)).filter((a) => a.kind === "copy");
  expect(bySpace).toEqual(byClick);
});

async function deleteByMenu(app: Page, title: string) {
  await row(app, title).click({ button: "right" });
  await app.getByRole("menuitem", { name: "Delete" }).click();
  await expect(row(app, title)).toHaveCount(0);
}

appTest("Undo by Cmd+Z brings a row back as a click on Undo does", async ({ app }) => {
  for (const title of ["undo-a", "undo-b", "undo-c"]) await quickAdd(app, title);
  const id = await row(app, "undo-a").getAttribute("data-page-id");
  await watchMotion(app);
  const returns = async () =>
    (await seenMotion(app)).filter((a) => a.row === id && a.duration === 240).length;

  await deleteByMenu(app, "undo-a");
  const glidesAfterDelete = await count(app, "glide");
  await app.locator("body").click({ position: { x: 0, y: 0 } });
  await app.keyboard.press(mod("Mod+z"));
  await expect(row(app, "undo-a")).toHaveCount(1);
  await expect.poll(returns).toBe(1);
  const glidesByKey = (await count(app, "glide")) - glidesAfterDelete - 1;

  await deleteByMenu(app, "undo-a");
  const glidesAfterSecondDelete = await count(app, "glide");
  await app.getByRole("button", { name: "Undo" }).click();
  await expect(row(app, "undo-a")).toHaveCount(1);
  await expect.poll(returns).toBe(2);
  const glidesByClick = (await count(app, "glide")) - glidesAfterSecondDelete - 1;

  expect(glidesByKey).toBeGreaterThan(0);
  expect(glidesByClick).toBe(glidesByKey);
});

appTest("every tick in a fast run plays in full", async ({ app }) => {
  for (const title of ["run-a", "run-b", "run-c", "run-d", "run-e"]) await quickAdd(app, title);
  await row(app, "run-a").click();
  await app.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await watchMotion(app);

  // The clicks land 60ms apart, each while the last tick's rows are still gliding. Dispatched on the
  // boxes themselves, since a pointer aimed at a moving row can land on its neighbour.
  await app.keyboard.press("Space");
  await app.evaluate(async () => {
    const pause = () => new Promise((resolve) => setTimeout(resolve, 60));
    for (const title of ["run-b", "run-c"]) {
      await pause();
      document.querySelector<HTMLElement>(`[aria-label="Complete ${title}"]`)?.click();
    }
  });

  await expect.poll(() => count(app, "copy")).toBe(3);
  const seen = await seenMotion(app);
  for (const copy of seen.filter((a) => a.kind === "copy")) {
    expect(copy).toMatchObject({ delay: 100, duration: 240 });
  }
  const glides = seen.filter((a) => a.kind === "glide");
  for (const glide of glides) expect([240, 320]).toContain(glide.duration);
  const restarted = glides.filter((g, i) => glides.findIndex((o) => o.row === g.row) !== i);
  expect(restarted.length).toBeGreaterThan(0);
});

appTest("with Reduce Motion a tick cross-fades its copy and the rows jump", async ({ app }) => {
  await app.emulateMedia({ reducedMotion: "reduce" });
  for (const title of ["calm-a", "calm-b"]) await quickAdd(app, title);
  await watchMotion(app);

  await app.getByRole("checkbox", { name: "Complete calm-a" }).click();
  await expect.poll(() => count(app, "copy")).toBe(1);

  const seen = await seenMotion(app);
  expect(seen.find((a) => a.kind === "copy")).toMatchObject({ delay: 0, duration: 150 });
  expect(seen.filter((a) => a.kind === "glide")).toHaveLength(0);
});

appTest(
  "Today sends one ripple out of the now dot, and stepping back to now sends none",
  async ({ app }) => {
    await openCalendarMode(app);
    const dot = app.locator("[data-now-dot]");
    await expect(dot).toBeVisible();
    const ripples = () =>
      dot.evaluate(
        (el) =>
          el
            .getAnimations({ subtree: true })
            .filter((a) => a instanceof CSSAnimation && a.animationName === "now-ping").length
      );

    await app.getByRole("button", { name: "Next week" }).click();
    await expect(dot).toHaveCount(0);
    await app.getByRole("button", { name: "Previous week" }).click();
    await expect(dot).toBeVisible();
    expect(await ripples()).toBe(0);

    await app.getByRole("button", { name: "Next week" }).click();
    await app.getByRole("button", { name: "Go to today" }).click();
    await expect(dot).toHaveClass(/animate-now-ping/);
    expect(await ripples()).toBe(1);
    await expect.poll(ripples).toBe(0);

    await app.keyboard.press("t");
    await expect.poll(ripples).toBe(1);
  }
);

/** Records, each frame, the name of every CSS animation playing on a closing menu or its items. */
async function watchMenuExit(app: Page) {
  await app.evaluate(() => {
    const seen = new Set<string>();
    const watch = () => {
      for (const menu of document.querySelectorAll('[role="menu"][data-state="closed"]')) {
        for (const a of menu.getAnimations({ subtree: true })) {
          if (a instanceof CSSAnimation) seen.add(a.animationName);
        }
      }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
    (window as unknown as { menuExit: Set<string> }).menuExit = seen;
  });
}

const seenMenuExit = (app: Page) =>
  app.evaluate(() => [...(window as unknown as { menuExit: Set<string> }).menuExit].sort());

appTest(
  "a menu pick blinks its item once as the menu fades, the pick already done",
  async ({ app }) => {
    await quickAdd(app, "pick-a");
    await watchMenuExit(app);

    await row(app, "pick-a").click({ button: "right" });
    await app.getByRole("menuitem", { exact: true, name: "Tomorrow" }).click();

    await expect(row(app, "pick-a").getByRole("button", { name: /^Date: / })).toBeVisible();
    await expect(app.locator('[role="menu"]')).toHaveCount(0);
    expect(await seenMenuExit(app)).toEqual(["menu-pick-blink", "menu-pick-out"]);
  }
);

appTest("a click while a picked menu fades passes through it", async ({ app }) => {
  await app.getByRole("button", { name: /^Sort (by|manually)/ }).click();
  const priority = await app.getByRole("menuitemradio", { name: "Priority" }).boundingBox();
  if (!priority) throw new Error("the sort menu's Priority item has no box");

  await app.getByRole("menuitemradio", { name: "Title" }).click();
  await app.mouse.click(priority.x + priority.width / 2, priority.y + priority.height / 2);

  await expect(app.locator('[role="menu"]')).toHaveCount(0);
  await expect(app.getByRole("button", { name: "Sort by title" })).toBeVisible();
});

appTest("with Reduce Motion a menu pick closes the menu at once", async ({ app }) => {
  await app.emulateMedia({ reducedMotion: "reduce" });
  await quickAdd(app, "pick-b");
  await watchMenuExit(app);

  await row(app, "pick-b").click({ button: "right" });
  await app.getByRole("menuitem", { exact: true, name: "Tomorrow" }).click();

  await expect(app.locator('[role="menu"]')).toHaveCount(0);
  expect(await seenMenuExit(app)).not.toContain("menu-pick-out");
});

const EASE_OUT = "cubic-bezier(0.25, 1, 0.5, 1)";
/** tw-animate's `zoom-in-96`, as WebKit computes it. */
const GROWN_FROM = "calc(96*1%)";

interface SeenCssAnimation {
  name: string;
  duration: number;
  easing: string;
  /** The element's data-state when the animation started. */
  state: string | null;
  /** The scale an enter animation starts from, as tw-animate reads it. */
  enterScale: string;
}

/** Records, each frame, every CSS animation that starts on an element matching `selector`. */
async function watchCssAnimations(app: Page, selector: string) {
  await app.evaluate((selector) => {
    const seen: SeenCssAnimation[] = [];
    const known = new WeakSet<Animation>();
    (window as unknown as { __css: SeenCssAnimation[] }).__css = seen;

    function frame() {
      for (const el of document.querySelectorAll(selector)) {
        for (const animation of el.getAnimations()) {
          if (!(animation instanceof CSSAnimation) || known.has(animation)) continue;
          known.add(animation);
          const style = getComputedStyle(el);
          seen.push({
            duration: Number(animation.effect?.getTiming().duration),
            easing: style.animationTimingFunction,
            enterScale: style.getPropertyValue("--tw-enter-scale").trim(),
            name: animation.animationName,
            state: el.getAttribute("data-state"),
          });
        }
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }, selector);
}

const seenCss = (app: Page) =>
  app.evaluate(() => (window as unknown as { __css: SeenCssAnimation[] }).__css);

async function openSchedulePicker(app: Page, title: string): Promise<Locator> {
  await quickAdd(app, `${title} today`);
  await openEditorForPage(app, title);
  await app.getByRole("button", { name: /^Scheduled: / }).click();
  const picker = app.getByRole("dialog", { name: "Schedule picker" });
  await expect(picker).toBeVisible();
  return picker;
}

appTest("a popover grows from its anchor, then fades out quickly", async ({ app }) => {
  await watchCssAnimations(app, '[data-slot="popover-content"]');
  const picker = await openSchedulePicker(app, "grow-a");

  await app.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);

  const seen = await seenCss(app);
  expect(seen.find((a) => a.name === "enter")).toMatchObject({
    duration: 240,
    easing: EASE_OUT,
    enterScale: GROWN_FROM,
    state: "open",
  });
  expect(seen.find((a) => a.name === "exit")).toMatchObject({ duration: 150, state: "closed" });
});

appTest("a menu opens at once and fades out on Escape", async ({ app }) => {
  await quickAdd(app, "menu-a");
  await watchCssAnimations(app, '[role="menu"]');

  await row(app, "menu-a").click({ button: "right" });
  await expect(app.getByRole("menu")).toBeVisible();
  await app.keyboard.press("Escape");
  await expect(app.getByRole("menu")).toHaveCount(0);

  const seen = await seenCss(app);
  expect(seen.filter((a) => a.state === "open")).toEqual([]);
  expect(seen).toEqual([expect.objectContaining({ duration: 150, name: "exit" })]);
});

appTest("a dialog presents over the slow length and leaves quickly", async ({ app }) => {
  await app.getByRole("button", { exact: true, name: "Settings" }).click();
  await app.getByRole("button", { exact: true, name: "General" }).click();
  const reset = app.getByRole("button", { exact: true, name: "Reset" });
  await centreInView(reset);
  await watchCssAnimations(app, '[data-slot="alert-dialog-content"]');

  await reset.click();
  await app.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  await expect(app.getByRole("alertdialog")).toHaveCount(0);

  const seen = await seenCss(app);
  expect(seen.find((a) => a.name === "enter")).toMatchObject({
    duration: 320,
    enterScale: GROWN_FROM,
  });
  expect(seen.find((a) => a.name === "exit")).toMatchObject({ duration: 150 });
});

appTest("with Reduce Motion a popover cross-fades rather than cutting", async ({ app }) => {
  await app.emulateMedia({ reducedMotion: "reduce" });
  await watchCssAnimations(app, '[data-slot="popover-content"]');
  await openSchedulePicker(app, "calm-pop");

  const seen = await seenCss(app);
  const enter = seen.find((a) => a.name === "enter");
  expect(enter).toMatchObject({ duration: 150 });
  expect(enter?.enterScale).not.toMatch(/96/);
});

appTest("the slash menu opens at once, mid-typing", async ({ app }) => {
  await quickAdd(app, "slash-a");
  await openEditorForPage(app, "slash-a");

  await app.keyboard.type("/");
  const box = app.locator('.tippy-box[data-theme="slash-menu"]');
  await expect(box).toBeVisible();
  const style = await box.evaluate((el) => {
    const computed = getComputedStyle(el);
    return { duration: computed.transitionDuration, opacity: computed.opacity };
  });

  expect(style).toEqual({ duration: "0s", opacity: "1" });
});

appTest(
  "every transition in the window runs on the scale's curve, none cut to 0s",
  async ({ app }) => {
    const timings = await app.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[class*='transition']")].map((el) => {
        const style = getComputedStyle(el);
        return {
          durations: style.transitionDuration,
          easing: style.transitionTimingFunction,
          what: el.getAttribute("aria-label") ?? el.className.slice(0, 60),
        };
      })
    );

    expect(timings.length).toBeGreaterThan(0);
    expect(timings.filter((t) => t.durations.split(", ").every((d) => d === "0s"))).toEqual([]);
    const isOnTheCurve = (easing: string) =>
      easing.split(EASE_OUT).join("").replace(/[\s,]/g, "") === "";
    expect(timings.filter((t) => !isOnTheCurve(t.easing))).toEqual([]);
  }
);
