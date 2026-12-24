#!/usr/bin/env node
// qa: CAL-28, INST-03, INST-06, WIN-01, WIN-05, WIN-08
// Drives the QA rows about the app's process, its first launch and its window, on Pikos Verify:
//
//   WIN-01   sized down and up, the window's layout fits it and the week shows as many days as the
//            width holds; full screen and minimised come and go; a drag can't take it below
//            560 by 480
//   INST-03  a second copy started while one runs exits, the running window comes forward, and the
//            log says second_instance_refused
//   INST-06  the first launch writes the database and the assets folder, and an empty view shows
//            its empty state with nothing panicking
//   WIN-05   Close Page, which Cmd+W and File → Close Page both send, closes the open page and
//            leaves the window
//   CAL-28   out of sight for a minute and a half, the week's current-time line is at the current time in
//            the first frame the window shows again
//   WIN-08   `open pikos-verify://today` brings the running window forward on Today
//
//   node scripts/verify-window-rows.mjs
//
// It launches a fresh Pikos Verify (scripts/verify-desktop.mjs, which builds it), takes the window
// to the front while it runs, and cleans up after itself. Exit 0 when every row passes.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  APP,
  BINARY,
  check,
  DATA,
  DB,
  drive,
  eventually,
  fillsScreen,
  LOG,
  pidOf,
  runRows,
} from "./lib/verify-rows.mjs";

const NO_PAGE_OPEN = "Select a page to start editing";
const CURRENT_VIEW = 'button[aria-current="true"]';
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

/** The name of the app macOS has in front, read without needing any permission. */
function frontApp() {
  const front = spawnSync("lsappinfo", ["front"], { encoding: "utf8" }).stdout.trim();
  const info = spawnSync("lsappinfo", ["info", "-only", "name", front], { encoding: "utf8" });
  return /"LSDisplayName"="(.*)"/.exec(info.stdout)?.[1] ?? "";
}

function windowState(mode) {
  return JSON.parse(mode ? drive("window-state", mode) : drive("window-state"));
}

/** The week's day columns and whether anything runs past the window's right edge. */
function layout() {
  return JSON.parse(
    drive(
      "eval",
      `await settle();
       return {
         columns: document.querySelectorAll('[aria-label="Week calendar"] [data-day-index]').length,
         overflows: document.documentElement.scrollWidth > innerWidth,
         visible: document.visibilityState === "visible",
         width: innerWidth,
       };`
    )
  );
}

/** Notes where the line is and what time it is, two frames after the window next shows: one to run
 *  in, and the one it drew. */
const NOTE_LINE_ON_RETURN = `
window.__lineOnReturn = null;
document.addEventListener("visibilitychange", function noted() {
  if (document.visibilityState !== "visible") return;
  document.removeEventListener("visibilitychange", noted);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.__lineOnReturn = lineNow();
  }));
});`;
const LINE_NOW = `const lineNow = () => {
  const at = new Date();
  const line = document.querySelector('[aria-label="Current time"]');
  return { minute: at.getHours() * 60 + at.getMinutes(), top: line ? parseFloat(line.style.top) : null };
};`;

function pageIsOpen() {
  return (
    drive("eval", `return !!document.querySelector('[aria-label="Page content"]');`) === "true"
  );
}

function logText() {
  return existsSync(LOG) ? readFileSync(LOG, "utf8") : "";
}

runRows(() => {
  console.log(drive("launch"));
  const pid = pidOf(drive("wait"));

  // INST-06
  check("INST-06", "the database is written", existsSync(DB));
  check(
    "INST-06",
    "the assets folder is made",
    existsSync(join(DATA, "assets")) && statSync(join(DATA, "assets")).isDirectory()
  );
  drive("click", "Inbox", "button");
  check(
    "INST-06",
    "the empty Inbox shows its empty state",
    eventually(() => drive("read").includes("Nothing here yet"))
  );
  check("WIN-08", "Inbox is the current view first", drive("read", CURRENT_VIEW).includes("Inbox"));
  check("INST-06", "nothing panicked", !logText().includes("[panic]"));

  // WIN-05
  drive("menu", "new_page");
  drive("type", "WIN-05 marker");
  drive("key", "Enter");
  drive("click", "WIN-05 marker", "link");
  check(
    "WIN-05",
    "a page is open before Close Page",
    eventually(() => pageIsOpen())
  );
  drive("menu", "close_page");
  check(
    "WIN-05",
    "Close Page closes the page",
    eventually(() => drive("read").includes(NO_PAGE_OPEN))
  );
  check("WIN-05", "the window stays, in the same process", pidOf(drive("wait")) === pid);

  // INST-03
  spawnSync("open", ["-a", "Finder"]);
  check(
    "INST-03",
    "another app is in front first",
    eventually(() => frontApp() === "Finder")
  );
  const second = spawnSync(BINARY, [], { timeout: 20_000 });
  check("INST-03", "the second copy exits on its own", second.status === 0 && !second.signal);
  check("INST-03", "the running copy keeps going", pidOf(drive("wait")) === pid);
  check(
    "INST-03",
    "the running window comes forward",
    eventually(() => frontApp() === "Pikos Verify")
  );
  check(
    "INST-03",
    "the log says second_instance_refused",
    eventually(() => logText().includes("second_instance_refused"))
  );

  // WIN-08. The app was started from its binary, so Launch Services learns its scheme here.
  spawnSync(LSREGISTER, ["-f", APP]);
  spawnSync("open", ["-a", "Finder"]);
  check(
    "WIN-08",
    "another app is in front first",
    eventually(() => frontApp() === "Finder")
  );
  const opened = spawnSync("open", ["pikos-verify://today"]);
  check("WIN-08", "macOS opens the link", opened.status === 0);
  check(
    "WIN-08",
    "the running window comes forward",
    eventually(() => frontApp() === "Pikos Verify")
  );
  check(
    "WIN-08",
    "it shows Today",
    eventually(() => drive("read", CURRENT_VIEW).includes("Today"))
  );
  check("WIN-08", "the same process took the link", pidOf(drive("wait")) === pid);

  // WIN-01. Each width is a layout breakpoint's, and the week's days follow it down and back up.
  const [x, y] = drive("window").split(" ").map(Number);
  drive("click", "Show calendar", "button");
  for (const [width, columns] of [
    [1480, 7],
    [1100, 5],
    [900, 5],
    [600, 3],
    [1480, 7],
  ]) {
    drive("window", String(x), String(y), String(width), "820");
    check(
      "WIN-01",
      `at ${width} wide the week shows ${columns} days`,
      eventually(() => layout().columns === columns)
    );
    check("WIN-01", `at ${width} wide nothing runs past the window's edge`, !layout().overflows);
  }

  const limits = windowState();
  check(
    "WIN-01",
    "a drag can't take the window below 560 by 480",
    limits.minWidth === 560 && limits.minHeight === 480
  );

  windowState("fullscreen");
  check(
    "WIN-01",
    "it goes full screen",
    eventually(() => windowState().fullscreen)
  );
  check(
    "WIN-01",
    "full screen fills the screen and shows the whole week",
    eventually(() => {
      const now = layout();
      return fillsScreen() && now.columns === 7 && !now.overflows;
    })
  );
  windowState("normal");
  check(
    "WIN-01",
    "it leaves full screen",
    eventually(() => !windowState().fullscreen)
  );
  check(
    "WIN-01",
    "it comes back at the size it had",
    eventually(() => layout().width === 1480)
  );

  // AppKit ignores a minimise until the window has finished leaving full screen, which is a moment
  // after it has its new size.
  const FINISH_ANIMATING_SECONDS = "2";
  spawnSync("sleep", [FINISH_ANIMATING_SECONDS]);
  windowState("minimized");
  check(
    "WIN-01",
    "it minimises",
    eventually(() => windowState().minimized)
  );
  check(
    "WIN-01",
    "the page knows it's hidden",
    eventually(() => !layout().visible)
  );
  windowState("normal");
  check(
    "WIN-01",
    "it comes back from the Dock",
    eventually(() => !windowState().minimized)
  );
  check(
    "WIN-01",
    "it comes back showing the week as it was",
    eventually(() => {
      const now = layout();
      return now.visible && now.columns === 7;
    })
  );
  check("WIN-01", "the same process kept going", pidOf(drive("wait")) === pid);

  // CAL-28
  const SECONDS_AWAY = 90;
  const before = JSON.parse(drive("eval", `${LINE_NOW} return lineNow();`));
  check("CAL-28", "the week shows the current-time line", before.top !== null);
  drive("eval", `${LINE_NOW} ${NOTE_LINE_ON_RETURN}`);
  windowState("minimized");
  check(
    "CAL-28",
    "the window is out of sight",
    eventually(() => !layout().visible)
  );
  spawnSync("sleep", [String(SECONDS_AWAY)]);
  windowState("normal");
  let after = null;
  eventually(() => {
    after = JSON.parse(drive("eval", "return window.__lineOnReturn;"));
    return after !== null;
  });
  // The line is where a fresh reading of the clock would put it once the page has settled.
  const settled = JSON.parse(drive("eval", `await settle(); ${LINE_NOW} return lineNow();`));
  check("CAL-28", "a minute turned while it was away", after?.minute > before.minute);
  const moved = (after?.top ?? 0) - before.top;
  const perMinute = (settled.top - before.top) / (settled.minute - before.minute);
  check(
    "CAL-28",
    `the line had moved ${after?.minute - before.minute} minutes in the first frame back`,
    perMinute > 0 && Math.abs(moved - perMinute * (after.minute - before.minute)) < perMinute / 2
  );
});
