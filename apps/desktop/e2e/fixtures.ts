import { test as base, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { BRIDGE_ORIGIN } from "../bridge/origin";
import { shiftedDateScript } from "./clock";
import { ensureLargeTemplate, LARGE_TOKEN_SUFFIX } from "./largeWorkspace";

/** Set by `pnpm test:e2e:linux`, whose browser runs in CI's Linux container. */
const isLinuxBrowser = Boolean(process.env["PW_TEST_CONNECT_WS_ENDPOINT"]);
/** Whether the page runs in a Mac browser, whose shortcuts and Tab order are the Mac's. */
export const isMacBrowser = process.platform === "darwin" && !isLinuxBrowser;
const MOD = isMacBrowser ? "Meta" : "Control";

/** The page write queue's debounce (see `PagesContext`). An edit reaches the writer
 *  only after it, and a reload inside it loses the edit: a known gap, not a row's.
 *  A test that only needs the edit stored calls `flushWrites`; sleeping past this is for
 *  tests whose subject is the debounce itself. */
export const WRITE_QUEUE_DEBOUNCE_MS = 800;

/** Which writer a lane runs the specs against. The bridge lane sets it in its config. */
export type StorageLane = "bridge" | "mock";

/** Tells one run's databases from the last, since a local bridge can outlive a run. */
const RUN = Date.now().toString(36);

/** What a test's workspace starts with. `large` is a 20,000-page copy of a prebuilt template
 *  (see `largeWorkspace.ts`), real writer only. */
export type StartingWorkspace = "empty" | "large";

/** `tightCache`: three rows a window, so every list pages, and a budget that holds little more
 *  than the list on screen, so switching views evicts and refetches. Each list shown is also
 *  checked against the database, and a test fails on any difference. */
const TIGHT_CACHE = { budgetBytes: 6_000, windowSize: 3 };

export const test = base.extend<{
  app: Page;
  firstRun: boolean;
  storage: StorageLane;
  tightCache: boolean;
  workspace: StartingWorkspace;
}>({
  app: async ({ page, workspace }, use) => {
    await page.goto("/");
    // Workspace auto-creates on first launch — wait for it to be ready. A large one takes longer
    // to open over the bridge.
    await expect(page.getByRole("main", { name: "Workspace" })).toBeVisible(
      workspace === "large" ? { timeout: 120_000 } : {}
    );
    await use(page);
  },
  // On the context rather than in `app`, so specs that navigate the raw `page`
  // themselves get the token too, and a reload keeps it.
  context: async ({ context, firstRun, storage, tightCache, workspace }, use, testInfo) => {
    await context.addInitScript({ content: shiftedDateScript() });
    if (tightCache) {
      await context.addInitScript({
        content: `window.__PIKOS_VIEW_CACHE__ = ${JSON.stringify(TIGHT_CACHE)};`,
      });
    }
    if (workspace === "large" && storage !== "bridge") {
      throw new Error("A large workspace needs the real writer; tag the test @large");
    }
    if (storage === "bridge") {
      let token = `${RUN}-${testInfo.testId}-${testInfo.retry}`;
      if (workspace === "large") {
        ensureLargeTemplate(String(testInfo.project.use.timezoneId));
        token += LARGE_TOKEN_SUFFIX;
      }
      await context.addInitScript({
        content: `window.__PIKOS_E2E_DB__ = ${JSON.stringify(token)};`,
      });
      if (firstRun)
        await context.addInitScript({ content: "window.__PIKOS_E2E_FIRST_RUN__ = true;" });
    }
    await use(context);
  },
  /** Launch as on a clean profile, through the app's first-launch path. Every other test
   *  starts on an empty database, without the tutorial a first launch plants. */
  firstRun: [false, { option: true }],
  // The real writer keeps the run's clock (`clock.ts`) and the zone the lane started it in,
  // so a clock the test pins or a spec's own zone splits one app across two dates
  // or zones, a state production cannot reach. A pass there proves nothing, so the
  // lane refuses rather than run it.
  page: async ({ page, storage, tightCache, timezoneId }, use, testInfo) => {
    if (storage === "bridge") {
      if (timezoneId !== testInfo.project.use.timezoneId) {
        throw new Error(
          `The real writer runs in ${String(testInfo.project.use.timezoneId)}, not ${String(timezoneId)}; tag the test @mock-only`
        );
      }
      page.clock.install = () =>
        Promise.reject(
          new Error("A pinned clock can't reach the real writer; tag the test @mock-only")
        );
    }
    // A hand sees where a drag is before letting go. Released sooner, the drop lands wherever the
    // app last drew it, which on a slow runner is short of where the pointer went.
    const release = page.mouse.up.bind(page.mouse);
    page.mouse.up = async (options) => {
      await framesDrawn(page, 3);
      await release(options);
    };
    await use(page);
    if (tightCache && !page.isClosed()) {
      const mismatches = await page
        .evaluate(
          () =>
            (globalThis as { __PIKOS_SHADOW_MISMATCHES__?: string[] })
              .__PIKOS_SHADOW_MISMATCHES__ ?? []
        )
        .catch(() => []);
      expect(mismatches, "a cached list differed from the database").toEqual([]);
    }
  },
  storage: ["mock", { option: true }],
  tightCache: [false, { option: true }],
  workspace: ["empty", { option: true }],
});

/** Waits until the page has drawn `count` more frames, so it has shown what the test last did. */
export async function framesDrawn(page: Page, count: number) {
  // Playwright polls once a frame, by the browser's own clock even where a test pins the page's.
  await page.waitForFunction((left) => left.pop() === undefined, Array<number>(count).fill(0));
}

/** Press a shortcut like "Mod+n", replacing Mod with the platform modifier. */
export function mod(combo: string): string {
  return combo.replace("Mod", MOD);
}

/** A folder or calendar row in the sidebar by its name. A row with pages ends its accessible name
 *  in the count ("Errands 2"), so the name matches with or without one. */
export function sidebarRow(scope: Locator | Page, name: string): Locator {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return scope.getByRole("button", { name: new RegExp(`^${escaped}( \\d+\\+?)?$`) });
}

/** A calendar's sidebar row, told from a folder of the same name by not being sortable. */
export function sidebarCalendarRow(scope: Locator | Page, name: string): Locator {
  return sidebarRow(scope, name).and(scope.locator(':not([aria-roledescription="sortable"])'));
}

/** Create a folder from the sidebar and name it. The name field exists only once the
 *  writer has made the folder, so keys typed before it takes focus are lost. */
export async function createFolder(page: Page, name: string) {
  await page
    .getByRole("toolbar", { name: "Folder actions" })
    .getByRole("button", { name: "New folder" })
    .click();
  await expect(
    page.getByRole("group", { name: "Views and folders" }).getByRole("textbox")
  ).toBeFocused();
  // Typed rather than filled: the row wraps the field in aria-disabled while it
  // renames, which fill() reads as a disabled field.
  await page.keyboard.press(mod("Mod+a"));
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
}

/** Show the calendar by its header button: a Mod+Shift+C pressed before the keyboard
 *  registry mounts, as after a reload, is dropped. */
export async function openCalendarMode(page: Page) {
  const calendarBtn = page.getByRole("button", { name: "Show calendar" });
  await calendarBtn.waitFor({ state: "visible" });
  if ((await calendarBtn.getAttribute("aria-pressed")) !== "true") {
    await calendarBtn.click();
  }
  const calendar = page.getByRole("region", { name: "Week calendar" });
  await expect(calendar).toBeVisible();
  await expect(calendar.locator("[data-scroll-opened]")).toBeAttached();
}

/** Files the app has asked Finder to show, oldest first. */
export function revealedFiles(page: Page) {
  return page.evaluate(() =>
    (
      globalThis as unknown as { __PIKOS_PLATFORM_CALLS__: { args: unknown[]; method: string }[] }
    ).__PIKOS_PLATFORM_CALLS__
      .filter((c) => c.method === "revealInDir")
      .map((c) => String(c.args[0]))
  );
}

/** Close Settings with Escape, once any list or dialog over it has finished leaving: one still
 *  fading out takes the Escape for itself, and Settings stays open. */
export async function closeSettings(page: Page) {
  const layerOverSettings = page.locator(
    '[data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"]'
  );
  await expect(layerOverSettings).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Settings" })).toHaveCount(0);
}

function hourLabel(hour: number) {
  return `${hour % 12 || 12}${hour < 12 ? "am" : "pm"}`;
}

/** The week grid's gutter label for an hour. */
export function gutterLabel(page: Page, hour: number) {
  return page
    .getByRole("region", { name: "Week calendar" })
    .getByText(hourLabel(hour), { exact: true })
    .first();
}

/** The gutter label straddles its hour line, so its middle is the line. */
export async function hourLineY(page: Page, hour: number) {
  const box = await gutterLabel(page, hour).boundingBox();
  if (!box) throw new Error(`no ${hourLabel(hour)} label`);
  return box.y + box.height / 2;
}

/** Scroll a target to the middle of whatever scrolls it, before a test aims the mouse at it.
 *  Playwright's scrollIntoViewIfNeeded stops as soon as the target shows, at whichever edge it
 *  came in from: a block left at the time grid's top edge sits under the all-day row, and a drag
 *  from there leaves the grid. Centred, there is room to drag or resize either way. Lint
 *  refuses scrollIntoViewIfNeeded in e2e for this reason. */
export async function centreInView(target: Locator) {
  await target.waitFor();
  // A list or grid still filling in moves what's on screen, so the target counts as centred only
  // once it holds still.
  await expect(async () => {
    // Typed by hand, as this file is also read without the DOM library, like the calls below.
    await target.evaluate(
      (el: { scrollIntoView(options: { block: "center"; inline: "nearest" }): void }) =>
        el.scrollIntoView({ block: "center", inline: "nearest" })
    );
    const centred = await target.boundingBox();
    await framesDrawn(target.page(), 5);
    expect(await target.boundingBox()).toEqual(centred);
  }).toPass();
}

/** A slow double-click: the second press lands 400 ms after the first, past the calendar's
 *  popover delay and inside the Mac's default double-click interval, so it carries click count 2
 *  as macOS would send it. `dblclick()` sends both presses at once. */
export async function slowDoubleClick(page: Page, target: Locator) {
  await centreInView(target);
  const box = await target.boundingBox();
  if (!box) throw new Error("no box to double-click");
  const x = box.x + Math.min(box.width / 2, 30);
  const y = box.y + box.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await page.waitForTimeout(400);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
}

/** Click the checkbox left of a calendar block's title. The box has no role inside the block's
 *  button, so the click goes through the block at an offset: a page-coordinate click on a block
 *  still settling landed on the grid and created an untitled page, where this one waits for the
 *  block to hold still and retries until the point hits it. */
export async function clickBlockCheckbox(block: Locator, title: string) {
  await block.hover();
  const blockBox = await block.boundingBox();
  const titleBox = await block.getByText(title).boundingBox();
  if (!blockBox || !titleBox) throw new Error(`no block titled ${title}`);

  await block.click({
    position: {
      x: titleBox.x - blockBox.x - 10,
      y: titleBox.y - blockBox.y + titleBox.height / 2,
    },
  });
}

/** Answer the question moving a repeating page's date or time asks. */
export async function answerMove(
  page: Page,
  answer: "This date" | "This and following dates" | "All dates"
) {
  const prompt = page.getByRole("alertdialog", { name: /^Move / });
  await prompt.getByRole("button", { exact: true, name: answer }).click();
  await expect(prompt).toHaveCount(0);
}

/** Open a page from the list and put the caret in its body. */
export async function openEditorForPage(page: Page, title: string) {
  await page.locator("[data-page-list-item]").getByText(title).click();
  const editor = page.getByRole("textbox", { name: "Page content" });
  await editor.click();
  return editor;
}

/** Send one command to the real writer behind this page, as its own database. For
 *  state the app can't create; everything else goes through the UI. */
export async function bridgeCall<T>(
  page: Page,
  command: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  const db = await page.evaluate(
    () => (globalThis as unknown as { __PIKOS_E2E_DB__?: string }).__PIKOS_E2E_DB__
  );
  const response = await fetch(`${BRIDGE_ORIGIN}/command`, {
    body: JSON.stringify({ args, command, db }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  const payload = (await response.json()) as { error?: unknown; value?: T };
  if (payload.error !== undefined) throw new Error(`${command}: ${JSON.stringify(payload.error)}`);
  return payload.value as T;
}

/** Commit every edit waiting in the editor and the write queue, and wait for it to land. */
export async function flushWrites(page: Page) {
  await page.evaluate(() =>
    (
      globalThis as unknown as { __PIKOS_E2E_FLUSH_WRITES__: () => Promise<void> }
    ).__PIKOS_E2E_FLUSH_WRITES__()
  );
}

/** Quit the app: leave the page, and have the writer close this test's database as the
 *  process exiting would. `page.goto("/")` relaunches it, opening the file afresh. Returns
 *  the workspace file's path, for changing it while the app is closed. */
export async function quitApp(page: Page): Promise<string> {
  const path = await bridgeCall<string>(page, "bridge_workspace_path");
  const db = await page.evaluate(
    () => (globalThis as unknown as { __PIKOS_E2E_DB__?: string }).__PIKOS_E2E_DB__
  );
  await page.goto("about:blank");
  await fetch(`${BRIDGE_ORIGIN}/command`, {
    body: JSON.stringify({ args: {}, command: "bridge_quit", db }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  return path;
}

/** Ring the bell sync and the CLI ring after writing the database, as Rust would. The test
 *  build listens on an in-page emitter for it (`appEvents.ts`). */
export async function ringDoorbell(
  page: Page,
  event: "calendar-sync:applied" | "workspace:external-change" = "workspace:external-change"
) {
  await page.evaluate((name) => {
    (globalThis as unknown as { __PIKOS_E2E_EMIT__: (event: string) => void }).__PIKOS_E2E_EMIT__(
      name
    );
  }, event);
}

/** Wipe + load the synced-calendar seed via the Developer settings tab. */
export async function seedSynced(page: Page) {
  await page.getByRole("button", { exact: true, name: "Settings" }).click();
  await page.getByRole("button", { name: "Developer" }).click();
  await page.getByRole("button", { name: "Seed Mock calendar sync" }).click();
  await page.getByRole("button", { name: "Replace data" }).click();
  // The gear comes back before the seed's rows reach the page; the calendar folders arrive with them.
  await expect(page.getByRole("button", { exact: true, name: "Settings" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Calendars" })).toBeVisible();
}

/** A wall-clock `offset` days from today, as a provider sends one. */
export async function stamp(page: Page, offset: number, time: string): Promise<string> {
  return page.evaluate(
    ([days, hm]) => {
      const d = new Date();
      d.setDate(d.getDate() + days);
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${hm}:00`;
    },
    [offset, time] as const
  );
}

/** A day `offset` from today, spelled the ways the app shows it, read in the
 *  browser so it's the lane's zone, not the test runner's. */
export function dayFrom(page: Page, offset: number) {
  return page.evaluate((days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return {
      header: d.toLocaleDateString("en-US", { day: "numeric", month: "short", weekday: "short" }),
      monthDay: d.toLocaleDateString("en-US", { day: "numeric", month: "short" }),
      picker: d.toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" }),
      weekday: d.toLocaleDateString("en-US", { weekday: "long" }),
    };
  }, offset);
}

/** A day `offset` from today as Quick Add reads it, with its year: "Dec 20, 2026". Read in the
 *  browser, so it's the lane's zone. With the year spelled out, Quick Add takes the day as typed
 *  whenever the test runs, where a month-day alone moves to next year once it has passed. */
export function typedDate(page: Page, offset: number): Promise<string> {
  return page.evaluate((days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });
  }, offset);
}

/** The open week view's last day, spelled as `typedDate` spells one, so a page there sits in the
 *  rightmost column whatever day the test runs, where a day counted from today, like tomorrow,
 *  falls off the week at its edge. */
export async function lastDayOfWeek(page: Page): Promise<string> {
  const label = await page
    .getByRole("region", { name: "Week calendar" })
    .getByLabel(/^All-day events,/)
    .last()
    .getAttribute("aria-label");
  const [month = "", day = ""] = (label ?? "").split(" ").slice(-2);
  const today = await page.evaluate(() => ({
    month: new Date().getMonth(),
    year: new Date().getFullYear(),
  }));
  const isNextYear = month === "January" && today.month === 11;
  const year = isNextYear ? today.year + 1 : today.year;

  return `${month.slice(0, 3)} ${day}, ${year}`;
}

/** A date `offset` days from today as the app prints it: in a list ("Dec 20", or "Jan 2, 2027"
 *  in another year) or in a sentence about a run of days ("Sun Dec 20"). The list shape carries
 *  the year only off this year, so a test that drops it fails on the days its date crosses one. */
export async function dayLabel(page: Page, offset: number, shape: "list" | "gap"): Promise<string> {
  return page.evaluate(
    ([days, kind]) => {
      const d = new Date();
      d.setDate(d.getDate() + days);
      const month = d.toLocaleDateString("en-US", { month: "short" });
      const day = d.getDate();
      const isAnotherYear = d.getFullYear() !== new Date().getFullYear();
      if (kind === "list")
        return isAnotherYear ? `${month} ${day}, ${d.getFullYear()}` : `${month} ${day}`;
      return `${d.toLocaleDateString("en-US", { weekday: "short" })} ${month} ${day}`;
    },
    [offset, shape] as const
  );
}

/** Create a page via Quick Add and wait for dialog to close. */
export async function quickAdd(page: Page, input: string) {
  await page.keyboard.press(mod("Mod+n"));
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("textbox", { name: "Quick Add input" }).fill(input);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).not.toBeVisible();
}

/** Add a page that has a subtitle, which only one written outside the app can. Real writer only. */
export async function quickAddWithSubtitle(page: Page, title: string, subtitle: string) {
  await quickAdd(page, title);
  const row = page.locator("[data-page-list-item]").filter({ hasText: title });
  const id = await row.getAttribute("data-page-id");
  await bridgeCall(page, "update_page", { id, updates: { subtitle } });
  await page.reload();
  await expect(row).toBeVisible();
}

export { expect };
