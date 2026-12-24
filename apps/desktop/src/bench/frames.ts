import { CALENDAR_DENSITY_STEPS, type CalendarDensity, type StorageAdapter } from "@pikos/core";
import { seededDocument } from "@pikos/core/seed";

import {
  DEFAULT_INTERFACE_TEXT_SCALE,
  INTERFACE_TEXT_SCALES,
  type InterfaceTextScale,
} from "@/shared/context/InterfaceSettingsContext";

import { nextPaint, whenShown } from "./session";

const PASSES = 5;
const SCROLL_FRAMES = 60;
/** Two and a half seconds to cross the week and back twice over, brisker than a careful drag. */
const DRAG_FRAMES = 150;
/** After a drop or a last letter, long enough for the save and the redraw that follows it. */
const AFTER_FRAMES = 75;
const PAGE_WORDS = [5_000, 20_000];
/** A hard flick of the trackpad: a screen of text about every seven frames. */
const PAGE_SCROLL_PX_PER_FRAME = 120;
const PAGE_SCROLL_FRAMES = 120;
/** A letter every fourth frame is 15 a second, faster than anybody types. */
const FRAMES_PER_LETTER = 4;
const LETTERS = 30;
const SETTLE_MS = 500;
const LARGE_SCALES = [1.5, 2] as const;
/** A panel's opening, and half a second after it. */
const OPEN_FRAMES = 40;
/** Two frames are 33 ms, how often a held key repeats at macOS's fastest setting. */
const FRAMES_PER_REPEAT = 2;

export interface FramePass {
  /** From each frame's start to the next one's, while the gesture moved. */
  gapsMs: number[];
  /** Which of those frames took the dragged block into another day, which redraws the week. */
  redraws?: number[];
  /** The gap after the press that picks a block up, and those from the moment it's let go. */
  pressGapMs?: number;
  dropGapsMs?: number[];
  /** What the gesture did, so a pass that moved nothing can't read as a smooth one: pixels
   *  scrolled, places the dragged block was drawn at, or letters typed. */
  moved: number;
}

export interface CalendarFrames {
  density: CalendarDensity;
  blocks: number;
  scrollablePx: number;
  scroll: FramePass[];
  drag: FramePass[];
}

export interface TextSizeFrames {
  /** The interface text size, as a multiple of its usual one. */
  scale: number;
  list: FramePass[];
  quickAdd: FramePass[];
  search: FramePass[];
}

/** What the text size gestures need of the app, so a hook's latest value is read at each call. */
export interface TextSizeControls {
  close: () => void;
  open: (dialog: "quick-add" | "search") => void;
  openSettings: (open: boolean) => void;
  setScale: (scale: InterfaceTextScale) => void;
  /** At the largest size the list is a drawer over the page, and a panel's opening closes it. */
  showList: () => void;
  step: (direction: 1 | -1) => void;
}

export interface LongPageFrames {
  words: number;
  scroll: FramePass[];
  type: FramePass[];
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Runs `input` once a frame and times from each frame to the next. The input goes in just after the
 * last paint, as the system's own does, so what it asks for on the next frame is drawn on that frame.
 */
async function timeFrames(frames: number, input: (frame: number) => void): Promise<number[]> {
  const gapsMs: number[] = [];
  let last = await nextFrame();
  for (let frame = 0; frame < frames; frame++) {
    input(frame);
    const start = await nextFrame();
    gapsMs.push(start - last);
    last = start;
  }

  return gapsMs;
}

/** When the next frame starts, resolved once it has painted. A message rather than a timer, which
 *  WebKit holds back 4 ms when one follows another. */
function nextFrame(): Promise<number> {
  return new Promise((resolve) =>
    requestAnimationFrame((start) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        resolve(start);
      };
      port2.postMessage(null);
    })
  );
}

const timeGrid = () => document.querySelector<HTMLElement>('[aria-label="Time grid"]')!;

/** Down the whole grid and back. */
async function scrollGrid(): Promise<FramePass> {
  const grid = timeGrid();
  const span = grid.scrollHeight - grid.clientHeight;
  grid.scrollTop = 0;
  await sleep(SETTLE_MS);

  let furthest = 0;
  const gapsMs = await timeFrames(SCROLL_FRAMES, (frame) => {
    const there = 1 - Math.abs(1 - (2 * (frame + 1)) / SCROLL_FRAMES);
    grid.scrollTop = span * there;
    furthest = Math.max(furthest, grid.scrollTop);
  });

  return { gapsMs, moved: furthest };
}

function pointer(type: string, target: EventTarget, x: number, y: number) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      cancelable: true,
      clientX: x,
      clientY: y,
      isPrimary: true,
      pointerId: 1,
      pointerType: "mouse",
    })
  );
}

/** Blocks a drag moves without a question: a repeating page's move asks which occurrences to take. */
function draggableBlocks() {
  return [...timeGrid().querySelectorAll<HTMLElement>("[data-cal-page-id]")].filter(
    (block) => !block.getAttribute("aria-label")?.includes(", repeats")
  );
}

const ghost = () =>
  timeGrid().querySelector<HTMLElement>("[aria-hidden].pointer-events-none.absolute.z-30");

/** Picks up a block, takes it across every day and up and down the grid, and drops it. The frames
 *  after the drop count too: that's when the move is saved and the week redrawn. */
async function dragBlock(pass: number): Promise<FramePass> {
  const candidates = draggableBlocks();
  const block = candidates[Math.floor((candidates.length * pass) / PASSES)];
  if (!block) throw new Error("no block in the week to drag");
  block.scrollIntoView({ block: "center" });
  await sleep(SETTLE_MS);

  const id = block.dataset["calPageId"]!;
  const label = block.getAttribute("aria-label");
  const box = block.getBoundingClientRect();
  const view = timeGrid().getBoundingClientRect();
  const from = { x: box.left + box.width / 2, y: box.top + Math.min(box.height / 2, 8) };
  const middle = { x: view.left + view.width / 2, y: view.top + view.height / 2 };
  const places = new Set<string>();
  const days = [...timeGrid().querySelectorAll('[role="group"]')].map((day) =>
    day.getBoundingClientRect()
  );
  const dayAt = (x: number) => days.findIndex((day) => x < day.right);
  const redraws: number[] = [];
  let day = dayAt(from.x);

  const gapsMs = await timeFrames(DRAG_FRAMES + AFTER_FRAMES, (frame) => {
    if (frame > DRAG_FRAMES) return;
    if (frame === 0) {
      pointer("pointerdown", block, from.x, from.y);
      return;
    }

    const turn = (frame / DRAG_FRAMES) * 2 * Math.PI;
    const x = middle.x + Math.sin(turn) * view.width * 0.42;
    const y = middle.y + Math.sin(turn * 2.25) * view.height * 0.4;
    const shown = ghost();
    if (shown) places.add(`${shown.style.left} ${shown.style.top}`);
    if (dayAt(x) !== day) redraws.push(frame - 1);
    day = dayAt(x);
    pointer(frame === DRAG_FRAMES ? "pointerup" : "pointermove", window, x, y);
  });

  const isWhereItWas = [
    ...timeGrid().querySelectorAll(`[data-cal-page-id="${CSS.escape(id)}"]`),
  ].some((el) => el.getAttribute("aria-label") === label);
  if (isWhereItWas) throw new Error("the dropped block didn’t move");

  return {
    dropGapsMs: gapsMs.slice(DRAG_FRAMES),
    gapsMs: gapsMs.slice(1, DRAG_FRAMES),
    moved: places.size,
    pressGapMs: gapsMs[0]!,
    redraws,
  };
}

/** Scrolling and dragging the week at every density, on whatever week the calendar shows. */
export async function timeCalendarFrames(
  setDensity: (density: CalendarDensity) => void
): Promise<CalendarFrames[]> {
  await whenShown(
    () =>
      document.querySelector('[aria-label="Week calendar"]')?.getAttribute("aria-busy") ===
        "false" && draggableBlocks().length > 0,
    "a week with blocks in it"
  );

  const times: CalendarFrames[] = [];
  for (const density of CALENDAR_DENSITY_STEPS) {
    setDensity(density);
    await sleep(SETTLE_MS);
    const grid = timeGrid();
    const found = {
      blocks: grid.querySelectorAll("[data-cal-page-id]").length,
      density,
      scrollablePx: grid.scrollHeight - grid.clientHeight,
    };
    const scroll: FramePass[] = [];
    const drag: FramePass[] = [];
    for (let pass = 0; pass < PASSES; pass++) scroll.push(await scrollGrid());
    for (let pass = 0; pass < PASSES; pass++) drag.push(await dragBlock(pass));
    times.push({ ...found, drag, scroll });
  }

  return times;
}

const editorFor = (id: string) =>
  document.querySelector<HTMLElement>(`[contenteditable="true"][data-page-id="${CSS.escape(id)}"]`);

async function scrollPage(scroller: HTMLElement): Promise<FramePass> {
  scroller.scrollTop = 0;
  await sleep(SETTLE_MS);

  let furthest = 0;
  const gapsMs = await timeFrames(PAGE_SCROLL_FRAMES, (frame) => {
    const steps = Math.min(frame + 1, PAGE_SCROLL_FRAMES - frame - 1);
    scroller.scrollTop = steps * PAGE_SCROLL_PX_PER_FRAME;
    furthest = Math.max(furthest, scroller.scrollTop);
  });

  return { gapsMs, moved: furthest };
}

/** Types mid-page at a fast typist's pace, then stops, which is when the page saves. */
async function typeMidPage(editor: HTMLElement): Promise<FramePass> {
  const paragraphs = [...editor.children].filter((block) => block.tagName === "P");
  const mid = paragraphs[Math.floor(paragraphs.length / 2)];
  if (!mid) throw new Error("the long page has no paragraphs");
  mid.scrollIntoView({ block: "center" });
  editor.focus();
  const range = document.createRange();
  range.selectNodeContents(mid);
  range.collapse(false);
  getSelection()?.removeAllRanges();
  getSelection()?.addRange(range);
  await sleep(SETTLE_MS);

  const before = mid.textContent?.length ?? 0;
  const typing = LETTERS * FRAMES_PER_LETTER;
  const gapsMs = await timeFrames(typing + AFTER_FRAMES, (frame) => {
    const isLetter = frame < typing && frame % FRAMES_PER_LETTER === 0;
    if (isLetter) document.execCommand("insertText", false, "x");
  });

  return { gapsMs, moved: (mid.textContent?.length ?? 0) - before };
}

/** Scrolling and typing in pages of a few thousand words, which is how long a long page is. */
export async function timeLongPageFrames(
  storage: StorageAdapter,
  openPage: (id: string) => void
): Promise<LongPageFrames[]> {
  const times: LongPageFrames[] = [];
  for (const words of PAGE_WORDS) {
    const page = await storage.createPage({
      content: seededDocument(words, 0, "prose").content,
      folderId: null,
      priority: 0,
      status: "not_started",
      tags: [],
      title: `A ${words}-word page to scroll`,
    });
    openPage(page.id);
    const what = `the ${words}-word page`;
    await whenShown(() => editorFor(page.id) != null, what);
    await whenShown(() => !editorFor(page.id)?.hasAttribute("aria-busy"), what);
    await nextPaint();

    const editor = editorFor(page.id)!;
    const scroller = editor.closest<HTMLElement>(".overflow-y-auto")!;
    const scroll: FramePass[] = [];
    const type: FramePass[] = [];
    for (let pass = 0; pass < PASSES; pass++) scroll.push(await scrollPage(scroller));
    for (let pass = 0; pass < PASSES; pass++) type.push(await typeMidPage(editor));
    times.push({ scroll, type, words });
  }

  return times;
}

/** Opens a panel and times it from the press. What it takes to draw is the press; the frames after
 *  are its way in. */
async function openPanel(panel: string, open: () => void, close: () => void): Promise<FramePass> {
  const shown = () => document.querySelector(panel) != null;
  await sleep(SETTLE_MS);
  const gapsMs = await timeFrames(OPEN_FRAMES, (frame) => {
    if (frame === 0) open();
  });
  const moved = shown() ? 1 : 0;
  close();
  await whenShown(() => !shown(), `${panel} to close`);

  return { gapsMs: gapsMs.slice(2), moved, pressGapMs: Math.max(...gapsMs.slice(0, 2)) };
}

/** Scrolling the list and opening Quick Add and search with the interface at its two largest sizes. */
export async function timeTextSizeFrames(
  list: () => HTMLElement | null,
  controls: TextSizeControls
): Promise<TextSizeFrames[]> {
  const times: TextSizeFrames[] = [];
  for (const scale of LARGE_SCALES) {
    controls.setScale(scale);
    await sleep(SETTLE_MS);
    const passes: TextSizeFrames = { list: [], quickAdd: [], scale, search: [] };
    for (let pass = 0; pass < PASSES; pass++) {
      controls.showList();
      await whenShown(() => list() != null, "the page list");
      passes.list.push(await scrollPage(list()!));
      passes.quickAdd.push(
        await openPanel(
          '[role="dialog"][aria-label="Quick Add"]',
          () => controls.open("quick-add"),
          controls.close
        )
      );
      passes.search.push(
        await openPanel(
          '[aria-label="Search pages"]',
          () => controls.open("search"),
          controls.close
        )
      );
    }
    times.push(passes);
  }
  controls.setScale(DEFAULT_INTERFACE_TEXT_SCALE);
  await sleep(SETTLE_MS);

  return times;
}

/** The size keys held in Settings, from the smallest size to the largest and back. Each step redraws
 *  every word in the window. */
export async function timeTextSizeSteps(controls: TextSizeControls): Promise<FramePass[]> {
  const steps = INTERFACE_TEXT_SCALES.length - 1;
  const scaleNow = () => document.documentElement.style.getPropertyValue("--ui-text-scale");
  controls.openSettings(true);
  const passes: FramePass[] = [];
  for (let pass = 0; pass < PASSES; pass++) {
    controls.setScale(INTERFACE_TEXT_SCALES[0]);
    await sleep(SETTLE_MS);
    const sizes = new Set<string>();
    const gapsMs = await timeFrames(2 * steps * FRAMES_PER_REPEAT + 10, (frame) => {
      sizes.add(scaleNow());
      const repeat = frame / FRAMES_PER_REPEAT;
      if (Number.isInteger(repeat) && repeat < 2 * steps) controls.step(repeat < steps ? 1 : -1);
    });
    passes.push({ gapsMs, moved: sizes.size });
  }
  controls.setScale(DEFAULT_INTERFACE_TEXT_SCALE);
  controls.openSettings(false);
  await sleep(SETTLE_MS);

  return passes;
}
