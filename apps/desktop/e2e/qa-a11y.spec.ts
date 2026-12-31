import type { Locator, Page } from "@playwright/test";

import {
  test as appTest,
  expect,
  isMacBrowser,
  mod,
  openCalendarMode,
  quickAdd,
  seedSynced,
  sidebarCalendarRow,
} from "./fixtures";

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
    const body = app.getByRole("textbox", { name: "Page content" });

    await appTest.step("A11Y-01 Quick Add creates it for today and opens it", async () => {
      await app.keyboard.press(mod("Mod+n"));
      await expect(quickAddDialog).toBeVisible();
      await app.keyboard.type(title);
      await app.keyboard.press(mod("Mod+t"));
      await app.keyboard.press("Shift+Enter");
      await expect(quickAddDialog).not.toBeVisible();
      await expect(app.getByRole("button", { name: /^Scheduled: Today/ })).toBeVisible();
      await expect(body).toBeFocused();
    });

    await appTest.step("A11Y-01 Escape leaves the editor and Space completes it", async () => {
      await app.keyboard.press("Escape");
      await expect(body).not.toBeFocused();
      await app.keyboard.press("Space");
      await expect(app.getByRole("button", { exact: true, name: "Reopen" })).toBeVisible();
      await expect(row).toHaveCount(0);
    });
  }
);

/** The key that steps through every control. macOS skips buttons on a bare Tab unless Full
 *  Keyboard Access is on, and Option-Tab is its way to reach them. */
const NEXT_CONTROL = isMacBrowser ? "Alt+Tab" : "Tab";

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

/** Each value a watched thing was drawn at, in order, with repeats dropped. */
type Drawn = Record<string, number[]>;

interface Film {
  changedAt: number;
  drawn: Drawn;
  moving: Set<string>;
  stillFrames: number;
}

/** Films the window frame by frame: how far `title` is ticked and dimmed, where the list and its rows
 *  sit, how a new notice shows, and every running animation that moves something. A fade isn't a
 *  move, and the line draining along a notice's foot is its timer. */
async function film(app: Page, title: string, stretchedBy: number) {
  await app.evaluate(
    ({ stretchedBy, title }) => {
      const footage: Film = {
        changedAt: performance.now(),
        drawn: {},
        moving: new Set(),
        stillFrames: 0,
      };
      (window as unknown as { __film: Film }).__film = footage;
      const stillness = ["opacity", "color", "backgroundColor"];
      const INSTANT_BELOW_MS = 1;
      const noticesBefore = new Set(document.querySelectorAll('[role="alert"]'));

      const note = (what: string, value: number) => {
        const values = (footage.drawn[what] ??= []);
        if (values[values.length - 1] === value) return;
        values.push(value);
        footage.changedAt = performance.now();
        footage.stillFrames = 0;
      };
      const opacityOf = (el: Element) => Number(getComputedStyle(el).opacity);

      /** How much of the check shows: faded, or drawn along its line (app.css's tick-draw). */
      const tickOf = (svg: Element) => {
        const { strokeDasharray, strokeDashoffset } = getComputedStyle(svg.querySelector("path")!);
        const isDrawing = strokeDasharray !== "none";
        const [dash = 1, gap = 0] = strokeDasharray.split(",").map(Number.parseFloat);
        const drawn = isDrawing ? (Number.parseFloat(strokeDashoffset) - gap) / dash : 1;
        return Number((opacityOf(svg) * drawn).toFixed(3));
      };

      function frame() {
        if ((window as unknown as { __film: Film }).__film !== footage) return;

        footage.stillFrames += 1;
        const copy = document.querySelector("[data-tick-copy]");
        const copyTick = copy?.querySelector(".task-checkbox svg");
        if (copy) note("leaving row's x", copy.getBoundingClientRect().x);
        if (copyTick) note("leaving row's tick", tickOf(copyTick));

        for (const block of document.querySelectorAll('[aria-label="Week calendar"] button')) {
          const blockTick = block.querySelector(".task-checkbox svg");
          if (!blockTick || !block.textContent?.includes(title)) continue;
          note("block's tick", tickOf(blockTick));
          note("block's title", opacityOf(block));
        }

        for (const row of document.querySelectorAll("[data-page-list-item]")) {
          const name = row.querySelector("[data-row-title]")?.textContent ?? "";
          note(`${name} row's x`, row.getBoundingClientRect().x);
          note(`${name} row's y`, row.getBoundingClientRect().y);
        }

        for (const notice of document.querySelectorAll('[role="alert"]')) {
          if (noticesBefore.has(notice)) continue;
          const name = notice.getAttribute("aria-label") ?? "";
          note(`${name} notice's y`, notice.getBoundingClientRect().y);
          note(`${name} notice's opacity`, opacityOf(notice));
        }

        for (const animation of document.getAnimations()) {
          const effect = animation.effect as KeyframeEffect;
          const target = effect.target;
          const isInstant = Number(effect.getTiming().duration) < INSTANT_BELOW_MS;
          const isTimer = target?.hasAttribute("data-toast-countdown") ?? false;
          if (isInstant || isTimer) continue;
          const [first, ...rest] = effect.getKeyframes().map((keyframe) => keyframe["translate"]);
          const isHold = first !== undefined && rest.every((place) => place === first);
          if (isHold) continue;
          const moved = effect
            .getKeyframes()
            .flatMap((keyframe) => Object.keys(keyframe))
            .filter((key) => !["composite", "computedOffset", "easing", "offset"].includes(key))
            .filter((key) => !stillness.includes(key) && !/^border\w+Color$/.test(key));
          for (const property of moved) {
            footage.moving.add(
              `${property} on ${target?.tagName} "${target?.getAttribute("class")}"`
            );
          }
        }

        for (const animation of document.getAnimations()) {
          const isPartWay = Number(animation.currentTime) > 0;
          const isSlowed = animation.playbackRate !== stretchedBy;
          if (isPartWay && isSlowed) animation.playbackRate = stretchedBy;
        }

        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    },
    { stretchedBy, title }
  );
}

/** Makes every animation started from here on `times` as long. A slow renderer can spend longer on
 *  one frame than a whole ease lasts, and an ease that fits between two frames films as a snap.
 *  `film` plays each one at full speed again once it has a frame of it part way. */
async function stretchAnimations(app: Page, times: number) {
  await app.evaluate((times) => {
    const root = document.documentElement;
    for (const name of ["--motion-quick", "--motion-base", "--motion-slow"]) {
      const length = CSSNumericValue.parse(getComputedStyle(root).getPropertyValue(name));
      root.style.setProperty(name, length.mul(times).to("ms").toString());
    }

    // eslint-disable-next-line @typescript-eslint/unbound-method -- called on the element below
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      const timing = typeof options === "number" ? { duration: options } : options;
      const delay = (timing?.delay ?? 0) * times;
      const duration = Number(timing?.duration ?? 0) * times;
      return animate.call(this, keyframes, { ...timing, delay, duration });
    };
  }, times);
}

/** What was filmed, once nothing watched has changed for a while. The while is counted in frames too:
 *  one slow frame can outlast it with the change still to be drawn. */
async function footageOf(app: Page): Promise<{ drawn: Drawn; moving: string[] }> {
  await app.waitForFunction(() => {
    const { changedAt, stillFrames } = (window as unknown as { __film: Film }).__film;
    return performance.now() - changedAt > 500 && stillFrames > 3;
  });
  return app.evaluate(() => {
    const { drawn, moving } = (window as unknown as { __film: Film }).__film;
    return { drawn, moving: [...moving] };
  });
}

/** The values passed through on the way from the first to the last: none when it snapped. */
function between(values: number[] | undefined): number[] {
  if (!values || values.length === 0) throw new Error("never on screen while filmed");
  const [from, to] = [values[0]!, values[values.length - 1]!];
  return values.filter((v) => v > Math.min(from, to) && v < Math.max(from, to));
}

/** Ticks `title` and undoes it, closes and opens the sidebar, then deletes the page, filming each. */
async function filmEachAction(app: Page, title: string, stretchedBy = 1) {
  const row = app.locator("[data-page-list-item]").filter({ hasText: title });
  const act = async (action: () => Promise<void>) => {
    await film(app, title, stretchedBy);
    await action();
    return footageOf(app);
  };

  const tick = await act(async () => {
    await row.getByRole("checkbox", { name: `Complete ${title}` }).click();
    await expect(row).toHaveCount(0);
  });
  const undo = await act(async () => {
    await app
      .getByRole("alert", { name: "Completed 1 page" })
      .getByRole("button", { name: "Undo" })
      .click();
    await expect(row).toBeVisible();
  });
  const close = await act(async () => {
    await app.getByRole("button", { name: "Hide sidebar" }).click();
    await expect(app.getByRole("button", { name: "Show sidebar" })).toBeVisible();
  });
  const open = await act(async () => {
    await app.getByRole("button", { name: "Show sidebar" }).click();
    await expect(app.getByRole("button", { name: "Hide sidebar" })).toBeVisible();
  });
  const deletion = await act(async () => {
    await row.click({ button: "right" });
    await app.getByRole("menuitem", { name: "Delete" }).click();
    await expect(app.getByRole("alert", { name: `Deleted “${title}”` })).toBeVisible();
  });

  return { close, deletion, open, tick, undo };
}

appTest(
  "a tick, the sidebar and the undo notice ease, and with Reduce motion on nothing moves",
  { tag: ["@A11Y-05"] },
  async ({ app }) => {
    const [eased, still, below] = ["Water the ferns", "Post the parcel", "Book the dentist"];
    for (const title of [eased, still, below]) await quickAdd(app, `${title} today`);
    await app
      .getByRole("button", { name: /^Today/ })
      .first()
      .click();
    await openCalendarMode(app);
    await expect(app.locator("[data-page-list-item]")).toHaveCount(3);

    const STRETCHED_BY = 20;
    await stretchAnimations(app, STRETCHED_BY);
    const moved = await filmEachAction(app, eased, STRETCHED_BY);
    await stretchAnimations(app, 1 / STRETCHED_BY);

    await appTest.step("A11Y-05 the tick and the dimmed title ease in, and back out", () => {
      const leavingTick = moved.tick.drawn["leaving row's tick"] ?? [];
      const [unticked, ticked] = [0, 1];
      // The leaving row's first frame can already show its tick part way.
      expect(between([unticked, ...leavingTick, ticked])).not.toEqual([]);
      for (const { drawn } of [moved.tick, moved.undo]) {
        expect(between(drawn["block's tick"])).not.toEqual([]);
        expect(between(drawn["block's title"])).not.toEqual([]);
      }
      expect(moved.tick.drawn["block's title"]?.slice(-1)).toEqual([0.5]);
      expect(moved.undo.drawn["block's title"]?.slice(-1)).toEqual([1]);
    });

    await appTest.step("A11Y-05 the sidebar slides shut and open", () => {
      expect(between(moved.close.drawn[`${below} row's x`])).not.toEqual([]);
      expect(between(moved.open.drawn[`${below} row's x`])).not.toEqual([]);
    });

    await appTest.step("A11Y-05 the undo notice rises as it fades in", () => {
      expect(between(moved.deletion.drawn[`Deleted “${eased}” notice's y`])).not.toEqual([]);
      expect(between(moved.deletion.drawn[`Deleted “${eased}” notice's opacity`])).not.toEqual([]);
    });

    await app.emulateMedia({ reducedMotion: "reduce" });
    const reduced = await filmEachAction(app, still);

    for (const [action, { drawn, moving }] of Object.entries(reduced)) {
      await appTest.step(`A11Y-05 with Reduce motion on nothing moves: ${action}`, () => {
        expect(moving).toEqual([]);
        const slid = Object.entries(drawn).filter(([, values]) => new Set(values).size > 2);
        expect(slid).toEqual([]);
      });
    }
    expect(reduced.tick.drawn["block's title"]).toEqual([1, 0.5]);
    expect(new Set(reduced.close.drawn[`${below} row's x`]).size).toBe(2);
  }
);
