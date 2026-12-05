#!/usr/bin/env node
// qa: INST-03, INST-06, WIN-05, WIN-08
// Drives the QA rows about the app's process, its first launch and its window, on Pikos Verify:
//
//   INST-03  a second copy started while one runs exits, the running window comes forward, and the
//            log says second_instance_refused
//   INST-06  the first launch writes the database and the assets folder, and an empty view shows
//            its empty state with nothing panicking
//   WIN-05   Close Page, which Cmd+W and File → Close Page both send, closes the open page and
//            leaves the window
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
  check(
    "WIN-05",
    "a page is open before Close Page",
    eventually(() => !drive("read").includes(NO_PAGE_OPEN))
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
});
