#!/usr/bin/env node
// qa: WIN-11
// Drives the QA row about the window's top edge, on Pikos Verify:
//
//   WIN-11  the panes' headers share one row with macOS's close, minimise and zoom buttons, centred
//           on them, with nothing under the buttons, and every empty part of the row, and the
//           list's title once it is in the row, moves the window; in full screen the row keeps no
//           gap for the buttons
//
//   node scripts/verify-title-bar-rows.mjs
//
// It checks the sidebar shown, hidden and in focus mode, from three panes down to the narrowest
// window, at 100% and 200% interface text, with a page and with the calendar. AppKit says where the
// buttons are; the page says where everything else is. "Moves the window" is Tauri's own rule for a
// press, applied to points across the row: macOS moves the window itself, so no script here drags
// it.
//
// It launches a fresh Pikos Verify (scripts/verify-desktop.mjs, which builds it), takes the window
// to the front while it runs, and cleans up after itself. Exit 0 when every check passes.

import { check, drive, eventually, runRows } from "./lib/verify-rows.mjs";

/** Widths for each layout, and how many panes show with the sidebar shown. The app judges a width
 *  by its text size, so 200% needs twice the points to show the same panes. */
const LAYOUTS = {
  "100%": [
    { height: 700, name: "wide", panes: 3, width: 1300 },
    { height: 700, name: "medium", panes: 2, width: 900 },
    { height: 480, name: "narrowest", panes: 1, width: 560 },
  ],
  "200%": [
    { height: 700, name: "wide", panes: 3, width: 2100 },
    { height: 480, name: "narrowest", panes: 1, width: 560 },
  ],
};
const [WIDE] = LAYOUTS["100%"];
/** How far two centres may sit apart and still read as one row, in points. */
const CENTRED = 1;
const LISTED_PAGES = 16;
/** How far apart the points read along the row are, in points. */
const SAMPLE_STEP = 4;
/** The narrowest empty stretch a person would aim for, in points: less is a button's own margin. */
const SMALLEST_GAP = 12;
/** The most a row with no gap for the buttons puts before its first control, in points. */
const FULL_SCREEN_INSET = 24;

/** What the window shows along its top edge: each pane's header as its own row, what sits in them,
 *  and the empty stretches Tauri doesn't drag from. */
const MEASURE = `
await settle();
const CONTROL = "button, a[href], input, textarea, select, [role=button], [role=separator], [role=link], [contenteditable=true]";
// The gaps inside a group of buttons belong to the group, and a press on the narrow window's scrim
// closes the list lying over the page.
const GROUP = "[role=toolbar], [role=group]";
const isScrim = (el) => el.getAttribute("aria-hidden") === "true" && el.getBoundingClientRect().width === innerWidth;
const drags = (el) => ["", "true"].includes(el.getAttribute("data-tauri-drag-region"));
const box = (r) => ({ bottom: r.bottom, left: r.left, right: r.right, top: r.top });
const rowOf = (el) => {
  let row = null;
  for (let at = el; at; at = at.parentElement) if (at.hasAttribute("data-tauri-drag-region")) row = at;
  return row;
};
const buttons = BUTTONS;
const centre = buttons[0].y + buttons[0].height / 2;
const rows = new Set();
const dead = [];
const scrim = [];
const name = (el) => (el.getAttribute("aria-label") || el.innerText || el.tagName).trim().slice(0, 40);
const isText = (el) => [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
const isContent = (el) => isScrim(el) || el.closest(CONTROL) || el.closest(GROUP) || isText(el);
let gap = null;
for (let x = 2; x < innerWidth; x += ${SAMPLE_STEP}) {
  const column = [4, centre - 10, centre, centre + 10, 2 * centre - 4].map((y) => document.elementFromPoint(x, y));
  for (const el of column) {
    const row = rowOf(el);
    if (row) rows.add(row);
    if (isScrim(el)) scrim.push(x);
  }
  const holder = column.some(isContent) ? null : column.find((el) => !drags(el));
  if (holder && !gap) dead.push((gap = { from: x, what: name(holder) }));
  if (gap) gap.to = x;
  if (!holder) gap = null;
}
const items = [];
for (const row of rows) {
  for (const el of row.querySelectorAll(CONTROL)) {
    const r = el.getBoundingClientRect();
    const isOnScreen = el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    if (visible(el) && isOnScreen) items.push({ ...box(r), name: name(el) });
  }
  const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(texts.currentNode);
    const r = range.getBoundingClientRect();
    const holder = texts.currentNode.parentElement;
    const isOnScreen = holder.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    if (r.width > 1 && r.height > 1 && isOnScreen)
      items.push({ ...box(r), name: texts.currentNode.data.trim().slice(0, 40) });
  }
}
return {
  dead: dead.filter((run) => run.to - run.from >= ${SMALLEST_GAP}),
  items,
  rows: [...rows].map((row) => box(row.getBoundingClientRect())),
  scale: Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-text-scale") || 1),
  width: scrim.length ? Math.min(...scrim) : innerWidth,
};`;

function windowButtons() {
  return JSON.parse(drive("window-buttons"));
}

function measure(buttons) {
  return JSON.parse(drive("eval", MEASURE.replace("BUTTONS", JSON.stringify(buttons))));
}

function centreOf(box) {
  return (box.top + box.bottom) / 2;
}

/** Everything wrong with the row as it stands, in words, when it should show `panes` headers. */
function faults(panes) {
  const buttons = windowButtons();
  const { dead, items, rows, width } = measure(buttons);
  const found = [];
  if (!buttons.every((b) => b.shown)) found.push("macOS isn't showing its buttons");
  const centre = buttons[0].y + buttons[0].height / 2;
  const buttonsRight = Math.max(...buttons.map((b) => b.x + b.width));
  const buttonsBottom = Math.max(...buttons.map((b) => b.y + b.height));

  if (rows.length !== panes) found.push(`${rows.length} headers drag the window, not ${panes}`);
  for (const row of rows) {
    const where = `the header at ${Math.round(row.left)}–${Math.round(row.right)}`;
    if (row.top !== 0) found.push(`${where} starts ${row.top} down`);
    if (Math.abs(centreOf(row) - centre) > CENTRED) {
      found.push(`${where} is centred at ${centreOf(row)}, the buttons at ${centre}`);
    }
  }
  const reach = Math.max(0, ...rows.map((row) => row.right));
  if (reach < width - SAMPLE_STEP) found.push(`the headers stop at ${reach} of ${width}`);

  for (const item of items) {
    if (Math.abs(centreOf(item) - centre) > CENTRED) {
      found.push(`${item.name} is centred at ${centreOf(item)}, the buttons at ${centre}`);
    }
    if (item.left < buttonsRight && item.top < buttonsBottom) {
      found.push(`${item.name} is under the buttons`);
    }
  }
  for (const { from, to, what } of dead) {
    found.push(`the empty part at ${from}–${to}, in ${what}, doesn't drag`);
  }

  return found;
}

/** Waits for the panes to stop moving: a pane sliding away can line up for a moment. */
function settled() {
  let last = "";
  eventually(() => {
    const { items, rows } = measure(windowButtons());
    const now = JSON.stringify([rows, items.map((item) => item.name)]);
    const isStill = now === last;
    last = now;
    return isStill;
  }, 5);
}

function checkRow(state, panes) {
  settled();
  const found = [...new Set(faults(panes))];
  check("WIN-11", found.length ? `${state}: ${found.join("; ")}` : state, found.length === 0);
}

function has(name) {
  return drive("controls").includes(`"${name}"`);
}

function sidebar(shown) {
  if (has(shown ? "Show sidebar" : "Hide sidebar")) {
    drive("click", shown ? "Show sidebar" : "Hide sidebar", "button");
  }
}

function size({ height, width }) {
  const [x, y] = drive("window").split(" ");
  drive("window", x, y, String(width), String(height));
}

/** The interface's own text size: the size commands act on it while Settings is open. */
function largestText() {
  drive("menu", "settings");
  for (let i = 0; i < 5; i++) drive("menu", "text_bigger");
  drive("click", "Close settings", "button");
  check(
    "WIN-11",
    "the interface text is at 200%",
    eventually(() => measure(windowButtons()).scale === 2)
  );
}

function checkEveryLayout(text) {
  for (const layout of LAYOUTS[text]) {
    size(layout);
    for (const panel of ["page", "calendar"]) {
      drive("click", `Show ${panel}`, "button");
      sidebar(true);
      checkRow(`${text} text, ${layout.name}, sidebar shown, ${panel}`, layout.panes);
      sidebar(false);
      checkRow(`${text} text, ${layout.name}, sidebar hidden, ${panel}`, 1);
    }
    drive("click", "Show page", "button");
    drive("menu", "page_focus");
    checkRow(`${text} text, ${layout.name}, focus mode`, 1);
    drive("menu", "page_focus");
  }
}

/** With the list scrolled, its title moves into the row, and has to drag the window from there. */
function checkListTitle() {
  size({ height: 480, width: WIDE.width });
  sidebar(true);
  drive("eval", `document.querySelector('[role="group"][aria-label="Inbox"]').scrollTop = 200;`);
  check(
    "WIN-11",
    "scrolled, the list's title is in the row",
    eventually(() =>
      measure(windowButtons()).items.some(
        (item) => item.name === "Inbox" && item.left > 200 && item.bottom < 52
      )
    )
  );
  check(
    "WIN-11",
    "the list's title drags the window",
    drive(
      "eval",
      `return [...document.querySelectorAll("[data-tauri-drag-region] span[data-tauri-drag-region]")]
  .some((el) => el.innerText === "Inbox" && visible(el));`
    ) === "true"
  );
  checkRow("scrolled list", WIDE.panes);
}

/** Where the first control along the row starts, in points from the window's left edge. */
function firstControl() {
  return Number(
    drive(
      "eval",
      `await settle();
for (let x = 1; x < innerWidth; x++) {
  const control = document.elementFromPoint(x, 26)?.closest("button");
  if (control) return control.getBoundingClientRect().left;
}
return innerWidth;`
    )
  );
}

function checkFullScreen() {
  const right = Math.max(...windowButtons().map((b) => b.x + b.width));
  sidebar(false);
  check(
    "WIN-11",
    "in a window the row starts past the buttons",
    eventually(() => firstControl() > right)
  );
  drive("window-state", "fullscreen");
  check(
    "WIN-11",
    "the window is full screen",
    eventually(() => JSON.parse(drive("window-state")).fullscreen)
  );
  for (const panel of ["page", "calendar"]) {
    drive("click", `Show ${panel}`, "button");
    check(
      "WIN-11",
      `in full screen the ${panel}'s row keeps no gap for the buttons`,
      eventually(() => firstControl() < FULL_SCREEN_INSET, 5)
    );
  }
  drive("window-state", "normal");
  check(
    "WIN-11",
    "back in a window, the row clears the buttons again",
    eventually(() => !JSON.parse(drive("window-state")).fullscreen && firstControl() > right)
  );
}

runRows(() => {
  console.log(drive("launch"));
  drive("wait");
  drive("click", "Inbox", "button");
  for (let i = 1; i <= LISTED_PAGES; i++) {
    drive("menu", "new_page");
    drive("type", `WIN-11 page ${i}`);
    drive("key", "Enter");
  }
  drive("click", "WIN-11 page 1", "link");

  checkEveryLayout("100%");
  checkListTitle();
  checkFullScreen();
  size(WIDE);
  largestText();
  checkEveryLayout("200%");
});
