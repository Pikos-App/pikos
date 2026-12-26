// What the marketing recordings share: the take harness, the framed opening on the
// week, and a visible fake cursor with the gestures that drive it. Playwright's own
// pointer never paints into the video, so every move a viewer should see goes
// through `window.__moveCursor` as well as the real mouse.

import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { setTimeout } from "timers/promises";

import type { Browser, CDPSession, Locator, Page } from "@playwright/test";

import { mod } from "./fixtures";

const RECORDINGS_DIR = join(import.meta.dirname, "..", "recordings");

/**
 * Monday 11 am. The marketing seeds lay the week out from day 0 and read only the date
 * part, so the hour moves no event.
 */
export const RECORDING_DATE = new Date("2026-03-16T11:00:00");

export type Theme = "dark" | "light";

const PIXELS_PER_POINT = 2;
const PNG_WIDTH_OFFSET = 16;
const DEFAULT_CURSOR_TRAVEL_MS = 350;
const DEFAULT_HOUR_HEIGHT = 64;
const cursorTravel = new WeakMap<Page, number>();

export interface Take {
  /** The calendar's hour height in px, one of the app's density steps; the app's default if unset. */
  hourHeight?: number;
  /** The mocked clock, on the recording week's Monday; `RECORDING_DATE` if unset. */
  now?: Date;
  /** The recordings/ folder its frames go in, and the name scripts/record.sh encodes them under. */
  name: string;
  theme: Theme;
  viewport: { height: number; width: number };
}

/** Wall-clock moments of a take, in ms. */
export interface TakeCuts {
  /** An ffmpeg filter for a take that moves in on part of the window, timed from `opensAt`. */
  camera?: string;
  opensAt: number;
  /** The moment the poster shows. */
  posterAt: number;
}

interface Frame {
  file: string;
  shownAt: number;
  size: string;
}

/**
 * Record one take of `flow` into recordings/<name>/ as PNG frames and their timings, which
 * scripts/record.sh encodes.
 *
 * Frames come from Chrome's screencast at two pixels a point. Playwright's own `recordVideo`
 * captures at one and compresses as it goes, which blurs text on a Retina screen.
 */
export async function recordTake(
  browser: Browser,
  { hourHeight, name, now = RECORDING_DATE, theme, viewport }: Take,
  flow: (page: Page) => Promise<TakeCuts>
): Promise<void> {
  const takeDir = join(RECORDINGS_DIR, name);
  mkdirSync(takeDir, { recursive: true });

  const ctx = await browser.newContext({ deviceScaleFactor: PIXELS_PER_POINT, viewport });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await fitWindowAround(cdp, viewport);
  await page.addInitScript(`localStorage.setItem('pikos-theme', '${theme}')`);
  if (hourHeight) {
    await page.addInitScript(`localStorage.setItem('pikos:calendarDensity', '${hourHeight}')`);
  }

  await page.clock.install({ time: now });
  await page.clock.resume();

  await page.goto("/");
  await page.waitForSelector('[role="main"][aria-label="Workspace"]', { timeout: 10000 });
  // Chrome underlines a lowercase weekday as a misspelling.
  await page.evaluate(() => {
    document.documentElement.spellcheck = false;
  });
  await page.waitForTimeout(500);

  const frames: Frame[] = [];
  const acks: Promise<unknown>[] = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = `${String(frames.length).padStart(5, "0")}.png`;
    const png = Buffer.from(data, "base64");
    writeFileSync(join(takeDir, file), png);
    frames.push({
      file,
      shownAt: metadata.timestamp! * 1000,
      size: `${png.readUInt32BE(PNG_WIDTH_OFFSET)}x${png.readUInt32BE(PNG_WIDTH_OFFSET + 4)}`,
    });
    acks.push(cdp.send("Page.screencastFrameAck", { sessionId }));
  });
  await cdp.send("Page.startScreencast", {
    format: "png",
    maxHeight: viewport.height * PIXELS_PER_POINT,
    maxWidth: viewport.width * PIXELS_PER_POINT,
  });

  const { camera = "null", opensAt, posterAt } = await flow(page);
  const endsAt = Date.now();
  // An ack still unanswered when the page closes rejects, and that fails the take.
  await cdp.send("Page.stopScreencast");
  await Promise.all(acks);
  await ctx.close();

  const expectedSize = `${viewport.width * PIXELS_PER_POINT}x${viewport.height * PIXELS_PER_POINT}`;
  const misfit = frames.find(({ shownAt, size }) => shownAt >= opensAt && size !== expectedSize);
  if (misfit) {
    throw new Error(`${name}/${misfit.file} is ${misfit.size}, not ${expectedSize}: record again`);
  }

  writeFileSync(join(takeDir, "camera"), camera);
  writeFileSync(join(takeDir, "frames.ffconcat"), frameList(frames, opensAt, endsAt));
  writeFileSync(join(takeDir, "poster-at"), String((posterAt - opensAt) / 1000));
}

/**
 * The screencast crops to the window, which Playwright sizes to the viewport with Chrome's toolbar
 * inside it. Resizing the window drops the viewport and its pixel ratio, so both are set again.
 */
async function fitWindowAround(cdp: CDPSession, viewport: Take["viewport"]) {
  const { windowId } = await cdp.send("Browser.getWindowForTarget");
  await cdp.send("Browser.setWindowBounds", {
    bounds: { height: viewport.height + 200, width: viewport.width + 50 },
    windowId,
  });
  // The resize lands after its reply, and would undo an override sent at once.
  await setTimeout(500);
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    ...viewport,
    deviceScaleFactor: PIXELS_PER_POINT,
    mobile: false,
  });
}

/** The frames as an ffmpeg concat list. Chrome sends one only when something changes, so each holds until the next. */
function frameList(frames: Frame[], opensAt: number, endsAt: number): string {
  const held = frames
    .map(({ file, shownAt }, i) => ({
      file,
      from: Math.max(shownAt, opensAt),
      to: frames[i + 1]?.shownAt ?? endsAt,
    }))
    .filter(({ from, to }) => to > from);
  const entries = held.map(
    ({ file, from, to }) => `file ${file}\nduration ${((to - from) / 1000).toFixed(3)}`
  );

  // ffmpeg drops the last entry's duration unless its file is named once more.
  return ["ffconcat version 1.0", ...entries, `file ${held[held.length - 1]!.file}`, ""].join("\n");
}

/**
 * Switch to the week calendar with `topHour` at the top, and return the moment the
 * finished video opens on: calendar framed, nothing selected, cursor parked
 * off-screen. A take ends in that same state so its last frame matches its first.
 * `cursorTravelMs` is how long the fake cursor takes to glide to each target.
 */
export async function openFramedWeek(
  page: Page,
  {
    cursorTravelMs = DEFAULT_CURSOR_TRAVEL_MS,
    hourHeight = DEFAULT_HOUR_HEIGHT,
    topHour,
  }: { cursorTravelMs?: number; hourHeight?: number; topHour: number }
): Promise<number> {
  cursorTravel.set(page, cursorTravelMs);
  await page.evaluate(injectCursor(cursorTravelMs));
  await parkCursor(page);

  await page.keyboard.press(mod("Mod+Shift+c"));
  await page.waitForTimeout(900);
  await frameFromHour(page, topHour, hourHeight);

  await page.waitForTimeout(400);
  return Date.now();
}

/**
 * Put `hour` at the top of the time grid. The 11 am clock auto-scrolls "now" near the
 * top, which pushes the morning above the fold. 40px is the collapsed 0–6am band,
 * `hourHeight` an hour after it, and 12px keeps the hour's own label whole.
 */
export async function frameFromHour(page: Page, hour: number, hourHeight = DEFAULT_HOUR_HEIGHT) {
  await weekRegion(page)
    .locator('[aria-label="Time grid"]')
    .evaluate(
      (el, scrollTop) => {
        el.scrollTop = scrollTop;
      },
      40 + (hour - 6) * hourHeight - 12
    );
}

export function weekRegion(page: Page): Locator {
  return page.getByRole("region", { name: "Week calendar" });
}

const injectCursor = (travelMs: number) => `
(() => {
  if (document.getElementById('fake-cursor')) return;
  const cursor = document.createElement('div');
  cursor.id = 'fake-cursor';
  cursor.innerHTML = \`<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M5 3L19 12L12 13L9 20L5 3Z" fill="white" stroke="black" stroke-width="1.5" stroke-linejoin="round"/>
  </svg>\`;
  cursor.style.cssText = \`
    position: fixed;
    top: 0;
    left: 0;
    width: 24px;
    height: 24px;
    z-index: 99999;
    pointer-events: none;
    transition: transform ${travelMs}ms cubic-bezier(0.25, 0.1, 0.25, 1);
    filter: drop-shadow(0 1px 2px rgba(0,0,0,0.3));
  \`;
  document.body.appendChild(cursor);

  window.__cursorX = 0;
  window.__cursorY = 0;

  window.__moveCursor = (x, y) => {
    window.__cursorX = x;
    window.__cursorY = y;
    cursor.style.transform = \`translate(\${x}px, \${y}px)\`;
  };

  window.__clickCursor = () => {
    cursor.style.transition = 'transform 0.1s ease';
    cursor.style.transform = \`translate(\${window.__cursorX}px, \${window.__cursorY}px) scale(0.85)\`;
    setTimeout(() => {
      cursor.style.transition = 'transform ${travelMs}ms cubic-bezier(0.25, 0.1, 0.25, 1)';
      cursor.style.transform = \`translate(\${window.__cursorX}px, \${window.__cursorY}px) scale(1)\`;
    }, 100);
  };
})();
`;

declare global {
  interface Window {
    __cursorX: number;
    __cursorY: number;
    __moveCursor: (x: number, y: number) => void;
    __clickCursor: () => void;
  }
}

export async function parkCursor(page: Page) {
  await page.evaluate(() => window.__moveCursor(-30, -30));
}

export async function moveTo(page: Page, x: number, y: number) {
  await page.evaluate(([tx, ty]) => window.__moveCursor(tx, ty), [x, y] as const);
  await page.waitForTimeout((cursorTravel.get(page) ?? DEFAULT_CURSOR_TRAVEL_MS) + 50);
}

export async function moveToLocator(page: Page, locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Element not found for cursor move");
  await moveTo(page, box.x + box.width / 2, box.y + box.height / 2);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export async function clickLocator(page: Page, locator: Locator) {
  await moveToLocator(page, locator);
  await page.evaluate(() => window.__clickCursor());
  await locator.click();
  await page.waitForTimeout(150);
}

export async function typeSlowly(page: Page, text: string, delayMs = 55) {
  for (const char of text) {
    await page.keyboard.type(char, { delay: delayMs });
  }
}

export async function dragFromTo(
  page: Page,
  startX: number,
  startY: number,
  endX: number,
  endY: number
) {
  await moveTo(page, startX, startY);
  await page.waitForTimeout(200);

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.waitForTimeout(100);

  const steps = 15;
  for (let i = 1; i <= steps; i++) {
    const progress = i / steps;
    const cx = startX + (endX - startX) * progress;
    const cy = startY + (endY - startY) * progress;
    await page.evaluate(([tx, ty]) => window.__moveCursor(tx, ty), [cx, cy] as const);
    await page.mouse.move(cx, cy);
    await page.waitForTimeout(20);
  }

  await page.waitForTimeout(200);
  await page.mouse.up();
}

export async function dragLocatorTo(
  page: Page,
  sourceLocator: Locator,
  targetX: number,
  targetY: number
) {
  const box = await sourceLocator.boundingBox();
  if (!box) throw new Error("Drag source not found");
  await dragFromTo(page, box.x + box.width / 2, box.y + box.height / 2, targetX, targetY);
}
