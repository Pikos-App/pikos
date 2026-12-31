// The page list's motion after an edit: rows glide from where they were to where they are, a ticked
// row leaves a copy of itself with its box ticked, a row an Undo brings back fades up, and the sun
// turns in when a tick empties Today. One measure before the edit, one after React commits it.
//
// Nothing waits on any of it. The list is true on the first frame and the motion only decorates it:
// a row's glide animates the `translate` property, which composes with the virtualizer's transform,
// and a copy is a clone outside React, inert and aria-hidden. A second edit while the first is still
// moving measures where things are on screen and starts every animation again from there, at full
// length. A tick instead adds to what is running: the rows it moves stay under the pointer until its
// own copy leaves, so a fast run looks like one tick, ten times, and no click lands on a neighbour.

import { EASE_OUT, MOTION } from "@pikos/ui";

import { prefersReducedMotion } from "@/shared/reducedMotion";

/** A row that moves within its section. */
export const GLIDE_MS = MOTION.base;
/** A row that moves into another section travels further, so it gets longer. */
export const GLIDE_ACROSS_MS = MOTION.slow;
/** A row an Undo brings back fades up from half. */
export const RETURN_MS = MOTION.base;
/** A ticked row's copy holds until its tick is drawn, then fades. */
export const COPY_HOLD_MS = 360;
export const COPY_FADE_MS = MOTION.base;
/** With Reduce Motion the copy only cross-fades. */
export const COPY_FADE_REDUCED_MS = MOTION.quick;
/** How far the copy drifts as it fades. */
const COPY_DRIFT_PX = 8;
export const SUN_MS = MOTION.slow;

/** A capture whose edit never reaches the list (a dialog took over, the write failed) is dropped
 *  after this, so a later, unrelated change can't play it. */
const CAPTURE_EXPIRES_MS = 1000;

/** A move smaller than this is rounding, not a move. */
const MIN_MOVE_PX = 0.5;

/** A row of the list as one measure found it. `top` is its layout place, in px from the top of the
 *  list's viewport, with any glide it is in the middle of taken out. */
export interface RowBox {
  top: number;
  height: number;
  /** The key of the section header above it, or "" before the first. */
  section: string;
  isPage: boolean;
}

/** What to do with a row that moved: glide it from `from` px away to its place, or, with null, stop
 *  any glide it is in and let it sit where it is. */
export interface Glide {
  key: string;
  from: number | null;
  duration: number;
}

export interface Plan {
  glides: Glide[];
  /** Rows the edit brought into the list. */
  arrived: string[];
  /** Whether the edit has reached the list. A render that moved nothing isn't the edit's. */
  changed: boolean;
}

/**
 * Pairs the rows before an edit with the rows after it. A row whose old or new place is off screen
 * jumps, since there's nothing to follow; so does a row in `except`, such as one just dropped, which
 * is already where the pointer left it. `offsetOf` is how far a row's running glide has it from its
 * old layout place right now, so the next glide starts where the row is on screen.
 */
export function planGlides(
  before: ReadonlyMap<string, RowBox>,
  after: ReadonlyMap<string, RowBox>,
  viewportHeight: number,
  offsetOf: (key: string) => number,
  except: ReadonlySet<string> = new Set()
): Plan {
  const glides: Glide[] = [];
  const arrived: string[] = [];
  let changed = false;
  const isOnScreen = (top: number, height: number) => top + height > 0 && top < viewportHeight;

  for (const [key, now] of after) {
    const was = before.get(key);
    if (!was) {
      arrived.push(key);
      changed = true;
      continue;
    }

    const isMoved = Math.abs(was.top - now.top) >= MIN_MOVE_PX;
    if (!isMoved) continue;
    changed = true;

    const from = was.top + offsetOf(key) - now.top;
    const canFollow =
      !except.has(key) && isOnScreen(was.top, was.height) && isOnScreen(now.top, now.height);
    const duration = was.section === now.section ? GLIDE_MS : GLIDE_ACROSS_MS;
    glides.push({ duration, from: canFollow ? from : null, key });
  }

  for (const key of before.keys()) {
    if (!after.has(key)) changed = true;
  }

  return { arrived, changed, glides };
}

/** The list being shown: its scrolling viewport, the element whose children are its rows, and an
 *  empty layer over them that holds the copies. */
export interface ListMotionHost {
  scroller: HTMLElement;
  rows: HTMLElement;
  copies: HTMLElement;
}

interface Measured {
  boxes: Map<string, RowBox>;
  elements: Map<string, HTMLElement>;
}

interface Copy {
  node: HTMLElement;
  /** Where the row was on screen, in px from the top of the copies layer. */
  top: number;
}

interface Capture {
  at: number;
  view: string;
  boxes: Map<string, RowBox>;
  copies: Map<string, Copy>;
  except: Set<string>;
  isRestoring: boolean;
  isTick: boolean;
}

let host: ListMotionHost | null = null;
let hostView: string | null = null;
let pending: Capture | null = null;
const running = new WeakMap<Element, Set<Animation>>();

/** Called by the list once it has mounted. Returns the call that lets go of it. */
export function registerListMotion(next: ListMotionHost): () => void {
  host = next;
  hostView = null;
  pending = null;

  return () => {
    if (host !== next) return;
    host = null;
    pending = null;
  };
}

export interface CaptureOptions {
  /** Pages being completed: each one on screen leaves a ticked copy where it was. */
  ticked?: readonly string[];
  /** An Undo: a row it brings back fades up from half. */
  isRestoring?: boolean;
  /** Rows that stay where the edit puts them, such as the ones a drop just placed. */
  except?: readonly string[];
}

/**
 * Called by an action that is about to change pages in the open list, before its write. A second
 * call before the first edit lands keeps the first one's copies and adds its own.
 */
export function captureListMotion({
  except = [],
  isRestoring = false,
  ticked = [],
}: CaptureOptions = {}): void {
  const list = host;
  if (!list || hostView === null) return;

  const { boxes, elements } = measure(list);
  const isSameView = pending !== null && pending.view === hostView;
  const copies = isSameView && pending ? pending.copies : new Map<string, Copy>();
  const viewportHeight = list.scroller.clientHeight;
  const layerTop = list.copies.getBoundingClientRect().top;

  for (const id of ticked) {
    const box = boxes.get(id);
    const row = elements.get(id);
    const isOnScreen = box && box.top + box.height > 0 && box.top < viewportHeight;
    if (!row || !isOnScreen || copies.has(id)) continue;
    copies.set(id, { node: copyOf(row), top: row.getBoundingClientRect().top - layerTop });
  }

  // The last tick under a header takes the header out too, and it goes with the page's copy.
  for (const [key, row] of ticked.length > 0 ? elements : []) {
    const isHeader = row.dataset["rowKind"] === "section-header";
    if (!isHeader || copies.has(key)) continue;
    copies.set(key, { node: copyOf(row), top: row.getBoundingClientRect().top - layerTop });
  }

  pending = {
    at: performance.now(),
    boxes,
    copies,
    except: new Set([...except, ...(isSameView && pending ? pending.except : [])]),
    isRestoring: isRestoring || (isSameView && pending ? pending.isRestoring : false),
    isTick: ticked.length > 0 || (isSameView && pending ? pending.isTick : false),
    view: hostView,
  };
}

/**
 * Called by the list after every commit. Does nothing unless an edit was captured; once the commit
 * that carries it lands, plays it. `view` names what the list shows and how it's sorted: a commit
 * that changes it replaced the list, and stays still. `noteFor` is the line a leaving copy carries,
 * such as when a ticked repeating page comes back. `onUntick` takes back a tick whose copy is still
 * held, clicked on the copy's own box.
 */
export function playListMotion(
  view: string,
  noteFor: (id: string) => string | null = () => null,
  onUntick: (id: string) => void = () => {}
): void {
  const list = host;
  if (!list) return;

  const isNewView = hostView !== null && hostView !== view;
  hostView = view;
  if (isNewView) {
    list.copies.replaceChildren();
    pending = null;
    return;
  }

  const capture = pending;
  if (!capture) return;
  if (performance.now() - capture.at > CAPTURE_EXPIRES_MS) {
    pending = null;
    return;
  }

  const { boxes, elements } = measure(list);
  const plan = planGlides(
    capture.boxes,
    boxes,
    list.scroller.clientHeight,
    (key) => offsetOf(elements.get(key)),
    capture.except
  );
  // A repeating page can keep its place in the list and only take its next date.
  const isNextDateShown = [...capture.copies].some(
    ([id, { node }]) => boxes.has(id) && elements.get(id)?.textContent !== node.textContent
  );
  if (!plan.changed && !isNextDateShown) return;
  pending = null;

  const reduce = prefersReducedMotion();
  for (const glide of plan.glides) {
    const row = elements.get(glide.key);
    if (!row) continue;

    if (capture.isTick && glide.from !== null) {
      const before = capture.boxes.get(glide.key);
      const now = boxes.get(glide.key);
      if (before && now) holdThenGlide(row, before.top - now.top, glide.duration, reduce);
      continue;
    }

    stopGlides(row);
    if (!reduce && glide.from !== null) startGlide(row, glide.from, glide.duration);
  }

  for (const key of plan.arrived) {
    const wasLeaving = dropCopy(list.copies, key);
    const row = elements.get(key);
    const fadesUp = capture.isRestoring && !reduce && !wasLeaving && boxes.get(key)?.isPage;
    if (row && fadesUp) fadeUp(row);
  }

  for (const [id, copy] of capture.copies) {
    const row = elements.get(id);
    const isPage = capture.boxes.get(id)?.isPage;
    const isBackForNextDate = isPage && row?.querySelector(".task-checkbox:not([data-checked])");
    if (row && !isBackForNextDate) continue;
    leave(list.copies, id, copy, reduce, row ? null : noteFor(id), onUntick);
  }

  const isAllClear = capture.isTick && plan.arrived.includes(EMPTY_STATE_KEY);
  if (isAllClear) showAllClear(elements.get(EMPTY_STATE_KEY), reduce);
}

/** The key the list's empty state is rendered under. */
const EMPTY_STATE_KEY = "empty-state";

function measure(list: ListMotionHost): Measured {
  const boxes = new Map<string, RowBox>();
  const elements = new Map<string, HTMLElement>();
  const viewTop = list.scroller.getBoundingClientRect().top;
  let section = "";

  for (const child of list.rows.children) {
    if (!(child instanceof HTMLElement)) continue;
    const key = child.dataset["rowKey"];
    if (key === undefined) continue;

    const kind = child.dataset["rowKind"];
    if (kind === "section-header" || kind === "completed-toggle") section = key;
    const rect = child.getBoundingClientRect();
    boxes.set(key, {
      height: rect.height,
      isPage: kind === "page",
      section,
      top: rect.top - viewTop - offsetOf(child),
    });
    elements.set(key, child);
  }

  return { boxes, elements };
}

/** How far a row's running glide has it from its layout place, read from the animated style. */
function offsetOf(row: Element | undefined): number {
  if (!row) return 0;
  if (!running.get(row)?.size) return 0;

  return translateY(getComputedStyle(row).getPropertyValue("translate"));
}

/** The y of a computed `translate`: "none", "6px", or "0px 12.5px". */
export function translateY(value: string): number {
  const [, y] = value.trim().split(/\s+/);
  const px = Number.parseFloat(y ?? "");
  return Number.isFinite(px) ? px : 0;
}

function startGlide(row: HTMLElement, from: number, duration: number) {
  const glide = row.animate([{ translate: `0 ${from}px` }, { translate: "0 0" }], {
    duration,
    easing: EASE_OUT,
  });
  track(row, glide);
}

/** Keeps a row where it was until the ticked copy leaves, then glides it, or with Reduce Motion lets
 *  it jump. Added to any glide already running, so each tick in a run keeps a hold of its own. */
function holdThenGlide(row: HTMLElement, from: number, duration: number, reduce: boolean) {
  const start = { translate: `0 ${from}px` };
  const glide = reduce
    ? row.animate([start, start], { composite: "add", duration: COPY_HOLD_MS })
    : row.animate([start, { translate: "0 0" }], {
        composite: "add",
        delay: COPY_HOLD_MS,
        duration,
        easing: EASE_OUT,
        fill: "backwards",
      });
  track(row, glide);
}

function track(row: HTMLElement, glide: Animation) {
  const glides = running.get(row) ?? new Set();
  running.set(row, glides.add(glide));
  glide.addEventListener("finish", () => glides.delete(glide));
  glide.addEventListener("cancel", () => glides.delete(glide));
}

function stopGlides(row: HTMLElement) {
  const glides = running.get(row);
  running.delete(row);
  for (const glide of glides ?? []) glide.cancel();
}

function fadeUp(row: HTMLElement) {
  row.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: RETURN_MS, easing: EASE_OUT });
}

/** Attributes that make a row findable: the copy is a picture of the row, never the row. */
const IDENTIFYING = [
  "id",
  "data-row-key",
  "data-row-kind",
  "data-index",
  "data-page-id",
  "data-page-list-item",
  "data-page-item",
  "data-active",
  "data-selected",
  "aria-current",
];

function copyOf(row: HTMLElement): HTMLElement {
  const node = row.cloneNode(true) as HTMLElement;
  for (const el of [node, ...node.querySelectorAll("*")]) {
    for (const name of IDENTIFYING) el.removeAttribute(name);
    el.classList.remove("animate-row-settle");
  }
  node.setAttribute("aria-hidden", "true");
  node.inert = true;
  node.dataset["tickCopy"] = "";

  return node;
}

/** Lays the copy over the place its row held, ticks its box and fades it out. It's drawn on the
 *  list's ground, so the row gliding up into that place stays under it until it fades. */
function leave(
  layer: HTMLElement,
  id: string,
  { node, top }: Copy,
  reduce: boolean,
  note: string | null,
  onUntick: (id: string) => void
) {
  dropCopy(layer, id);
  node.dataset["tickCopy"] = id;
  node.style.cssText = `position:absolute;left:0;top:0;width:100%;pointer-events:none;background-color:var(--surface-content);transform:translateY(${top}px)`;
  if (note) addNote(node, note);
  layer.append(node);

  // The box ticks in on its own transition, so the copy is laid out unticked first.
  const box = node.querySelector<HTMLElement>(".task-checkbox");
  if (box) {
    box.style.borderColor = "";
    void box.offsetWidth;
    box.dataset["checked"] = "";
    box.dataset["ticking"] = "";
    layUntick(node, box, () => onUntick(id));
  }

  const fade = reduce
    ? node.animate([{ opacity: 1 }, { opacity: 0 }], {
        delay: COPY_HOLD_MS,
        duration: COPY_FADE_REDUCED_MS,
        fill: "forwards",
      })
    : node.animate(
        [
          { opacity: 1, translate: "0 0" },
          { opacity: 0, translate: `${COPY_DRIFT_PX}px 0` },
        ],
        { delay: COPY_HOLD_MS, duration: COPY_FADE_MS, easing: EASE_OUT, fill: "forwards" }
      );
  fade.addEventListener("finish", () => node.remove());
  fade.addEventListener("cancel", () => node.remove());
}

/** Takes out the copy a page or header left, when it is back in the list before its copy is gone. */
function dropCopy(layer: HTMLElement, id: string): boolean {
  const copy = [...layer.children].find(
    (node) => node instanceof HTMLElement && node.dataset["tickCopy"] === id
  );
  copy?.remove();

  return copy !== undefined;
}

/** Makes the copy's box answer a click while it's held, since the row it pictures has gone and the
 *  click would reach whatever is under it. The rest of the copy stays inert. */
function layUntick(copy: HTMLElement, box: HTMLElement, untick: () => void) {
  const { height, left, top, width } = box.getBoundingClientRect();
  const from = copy.getBoundingClientRect();
  const target = document.createElement("span");
  target.dataset["untick"] = "";
  target.style.cssText = `position:absolute;pointer-events:auto;left:${left - from.left}px;top:${top - from.top}px;width:${width}px;height:${height}px`;
  target.addEventListener("click", () => {
    copy.remove();
    untick();
  });

  copy.inert = false;
  for (const child of copy.children) if (child instanceof HTMLElement) child.inert = true;
  copy.append(target);
  setTimeout(() => target.remove(), COPY_HOLD_MS);
}

/** Sets `note` on the copy's title line, after the title, which gives up width to it. The copy is
 *  aria-hidden: whoever needs the note read out hears it from the action that ticked the row. */
function addNote(copy: HTMLElement, note: string) {
  const title = copy.querySelector<HTMLElement>("[data-row-title]");
  const line = title?.parentElement;
  if (!title || !line) return;

  line.style.cssText =
    "display:flex;align-items:baseline;column-gap:calc(8px*var(--ui-text-scale,1))";
  title.style.minWidth = "0";
  const words = document.createElement("span");
  words.className = "shrink-0 text-sm leading-none whitespace-nowrap text-subtle";
  words.dataset["comesBack"] = "";
  words.textContent = note;
  title.after(words);
}

/** Brings the empty state in as the last ticked copy leaves, its sun turning in with it. */
function showAllClear(emptyState: HTMLElement | undefined, reduce: boolean) {
  const afterTheTick = { delay: COPY_HOLD_MS, easing: EASE_OUT, fill: "backwards" } as const;
  emptyState?.animate([{ opacity: 0 }, { opacity: 1 }], {
    ...afterTheTick,
    duration: MOTION.quick,
  });
  if (reduce) return;

  const sun = emptyState?.querySelector("[data-turns-in]");
  sun?.animate(
    [
      { opacity: 0.4, transform: "rotate(-45deg) scale(0.8)" },
      { opacity: 1, transform: "none" },
    ],
    { ...afterTheTick, duration: SUN_MS }
  );
}
