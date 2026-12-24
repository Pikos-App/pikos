#!/usr/bin/env node
// qa: SET-08, PROD-06, INST-01, INST-07:3
// Drives the QA rows about the menu bar, the log and the build's Google sign-in, on Pikos Verify,
// through AppKit's own menu:
//
//   SET-08   every item the row names is in its menu under its key, and choosing it does what it
//            says. Cut, Copy and Paste are checked enabled over a selection but not pressed, so a
//            run leaves the clipboard as it was. The Help pages and Check for Updates are checked
//            present and enabled: pressing a Help item opens the browser, and Pikos Verify has no
//            update feed to check.
//   PROD-06  Settings → General → Open log file opens pikos.log in the app macOS gives .log files
//   INST-01  built with the Google client in the shell, as qa:build and the release build are, Add
//            account offers Google Calendar enabled. Nothing here signs in.
//   INST-07  About names the build, Pikos Verify here, and Quit says Pikos. The names and icon of
//            the builds people open are scripts/check-app-identity.mjs's.
//
//   node scripts/verify-menu-rows.mjs
//
// It launches a fresh Pikos Verify (scripts/verify-desktop.mjs, which builds it), brings its window
// to the front for each menu choice, and cleans up after itself. Exit 0 when every row passes.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

import { check, drive, eventually, LOG, pidOf, runRows } from "./lib/verify-rows.mjs";

const CARGO_TOML = new URL("../apps/desktop/src-tauri/Cargo.toml", import.meta.url);
const NO_PAGE_OPEN = "Select a page to start editing";
const EDITOR = '[aria-label="Page content"]';
const MARKER = " SET-08 marker";
const WELCOME_PAGE = "Welcome to Pikos";

/** Each item the row names, by menu, title and key as AppKit lists them. */
const ROW_ITEMS = [
  ["Pikos", "Check for Updates…", ""],
  ["Pikos", "Settings…", "cmd+,"],
  ["File", "New Page", "cmd+n"],
  ["File", "Close Page", "cmd+w"],
  ["Edit", "Undo", "cmd+z"],
  ["Edit", "Redo", "shift+cmd+z"],
  ["Edit", "Cut", "cmd+x"],
  ["Edit", "Copy", "cmd+c"],
  ["Edit", "Paste", "cmd+v"],
  ["Edit", "Select All", "cmd+a"],
  ["View", "Hide Sidebar", "cmd+\\"],
  ["View", "Show Calendar", "shift+cmd+c"],
  ["Window", "Minimize", "cmd+m"],
  ["Window", "Toggle Full Screen", "ctrl+cmd+f"],
  ["Help", "Pikos FAQ", ""],
  ["Help", "Release Notes", ""],
  ["Help", "Keyboard Shortcuts", "cmd+/"],
  ["Help", "Report a Bug", ""],
];

function menuBar() {
  return JSON.parse(drive("menu-bar"));
}

/** Every item titled `title` in `menu`: AppKit lists an alternate of some, like full screen's. */
function itemsTitled(bar, menu, title) {
  return (
    bar.find((entry) => entry.title === menu)?.items.filter((item) => item.title === title) ?? []
  );
}

function isEnabled(menu, title) {
  return itemsTitled(menuBar(), menu, title).some((item) => item.enabled);
}

function shortcut(item) {
  return [...item.modifiers, item.key].filter(Boolean).join("+");
}

function choose(...path) {
  return JSON.parse(drive("choose", ...path)).windows;
}

function windowState(mode) {
  return JSON.parse(mode ? drive("window-state", mode) : drive("window-state"));
}

/** What `js`, an async function body run in the window, returns. The launcher prints a string
 *  bare and anything else as JSON, so the value goes over as JSON either way. */
function evaluate(js) {
  return JSON.parse(drive("eval", `return JSON.stringify(await (async () => { ${js} })());`));
}

/** The open Settings section's headings, or null while Settings is closed. */
function settingsHeadings() {
  return evaluate(
    `const settings = document.querySelector('[role="region"][aria-label="Settings"]');
     return settings ? [...settings.querySelectorAll("h1, h2")].map((h) => h.textContent) : null;`
  );
}

function editorText() {
  return evaluate(`return document.querySelector('${EDITOR}')?.textContent ?? "";`);
}

function hasControl(label) {
  return evaluate(`return !!document.querySelector('button[aria-label="${label}"]');`);
}

function calendarShows() {
  return evaluate(
    `return document.querySelector('[aria-label="Week calendar"]')?.checkVisibility() ?? false;`
  );
}

function fillsScreen() {
  return evaluate(`return innerWidth === screen.width && innerHeight === screen.height;`);
}

function logText() {
  return existsSync(LOG) ? readFileSync(LOG, "utf8") : "";
}

function frontApp() {
  const front = spawnSync("lsappinfo", ["front"], { encoding: "utf8" }).stdout.trim();
  const info = spawnSync("lsappinfo", ["info", "-only", "name", "-only", "pid", front], {
    encoding: "utf8",
  }).stdout;
  return {
    name: /"LSDisplayName"="(.*)"/.exec(info)?.[1] ?? "",
    pid: Number(/"pid"=(\d+)/.exec(info)?.[1] ?? 0),
  };
}

function visiblePids() {
  const list = spawnSync("lsappinfo", ["visibleProcessList"], { encoding: "utf8" }).stdout;
  return [...list.matchAll(/(ASN:[^-]+-[^-]+)-/g)].map(([, asn]) => {
    const info = spawnSync("lsappinfo", ["info", "-only", "pid", asn], { encoding: "utf8" }).stdout;
    return Number(/"pid"=(\d+)/.exec(info)?.[1] ?? 0);
  });
}

function holdsOpen(pid, path) {
  const files = spawnSync("lsof", ["-p", String(pid), "-Fn"], { encoding: "utf8" }).stdout;
  return files.split("\n").includes(`n${path}`);
}

function aboutLine() {
  const version = /^version = "(.+)"/m.exec(readFileSync(CARGO_TOML, "utf8"))?.[1];
  const commit = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
    encoding: "utf8",
  }).stdout.trim();
  return `Version ${version} (${commit})`;
}

runRows(() => {
  console.log(drive("launch"));
  const pid = pidOf(drive("wait"));
  // A first launch opens on Today a moment after the workspace, which would undo a choice made in
  // that moment.
  check(
    "SET-08",
    "the first launch opens on its invitation",
    eventually(() => drive("read").includes("Add a page"))
  );
  drive("click", "Start here", "button");
  drive("click", WELCOME_PAGE, "link");
  check(
    "SET-08",
    "the welcome page opens",
    eventually(() => editorText().includes("Your pages stay on this device"))
  );

  // SET-08. Each item the row names, under its key.
  const bar = menuBar();
  const about = bar.find((entry) => entry.title === "Pikos")?.items[0]?.title ?? "";
  check("SET-08", "the Pikos menu opens with About Pikos", about.startsWith("About Pikos"));
  check("INST-07", `About names the build: ${about}`, about === "About Pikos Verify");
  check("INST-07", "Quit says Pikos", itemsTitled(bar, "Pikos", "Quit Pikos").length === 1);
  for (const [menu, title, key] of ROW_ITEMS) {
    const items = itemsTitled(bar, menu, title);
    check(
      "SET-08",
      `${menu} › ${title} is there${key ? ` under ${key}` : ""}`,
      items.some((item) => shortcut(item) === key)
    );
  }
  for (const title of ["Pikos FAQ", "Release Notes", "Report a Bug"]) {
    check("SET-08", `Help › ${title} is enabled`, isEnabled("Help", title));
  }
  check("SET-08", "Check for Updates… is enabled", isEnabled("Pikos", "Check for Updates…"));

  choose("Pikos", "Settings…");
  check(
    "SET-08",
    "Settings… opens Settings",
    eventually(() => settingsHeadings() !== null)
  );
  drive("key", "Escape");
  check(
    "SET-08",
    "Escape closes Settings",
    eventually(() => settingsHeadings() === null)
  );

  choose("Help", "Keyboard Shortcuts");
  check(
    "SET-08",
    "Keyboard Shortcuts opens Settings on its shortcuts",
    eventually(() => settingsHeadings()?.[0] === "Keyboard shortcuts")
  );
  drive("key", "Escape");

  choose("File", "Close Page");
  check(
    "SET-08",
    "Close Page closes the open page",
    eventually(() => drive("read").includes(NO_PAGE_OPEN))
  );
  check(
    "SET-08",
    "with no page open, Format › Bold is dimmed",
    eventually(() => !isEnabled("Format", "Bold"))
  );

  choose("File", "New Page");
  check(
    "SET-08",
    "New Page opens Quick Add with its field focused",
    eventually(() =>
      evaluate(`return document.activeElement?.getAttribute("aria-label") === "Quick Add input";`)
    )
  );
  drive("key", "Escape");

  // Edit acts on the page through the responder chain, as a click on it does.
  drive("click", WELCOME_PAGE, "link");
  evaluate(
    `const editor = document.querySelector('${EDITOR}');
     editor.focus();
     getSelection().selectAllChildren(editor);
     getSelection().collapseToEnd();
     type(${JSON.stringify(MARKER)});
     await settle();
     return true;`
  );
  check("SET-08", "the marker is typed at the page's end", editorText().endsWith(MARKER));
  choose("Edit", "Undo");
  check(
    "SET-08",
    "Undo takes the typing back",
    eventually(() => !editorText().includes(MARKER))
  );
  choose("Edit", "Redo");
  check(
    "SET-08",
    "Redo puts it back",
    eventually(() => editorText().endsWith(MARKER))
  );
  choose("Edit", "Select All");
  check(
    "SET-08",
    "Select All selects the whole page",
    eventually(() =>
      evaluate(
        `const editor = document.querySelector('${EDITOR}');
         return getSelection().toString().trim() === editor.innerText.trim();`
      )
    )
  );
  for (const title of ["Cut", "Copy", "Paste"]) {
    check("SET-08", `${title} is enabled over the selection`, isEnabled("Edit", title));
  }

  choose("View", "Hide Sidebar");
  check(
    "SET-08",
    "Hide Sidebar hides it",
    eventually(() => hasControl("Show sidebar"))
  );
  check(
    "SET-08",
    "the item then reads Show Sidebar",
    eventually(() => itemsTitled(menuBar(), "View", "Show Sidebar").length === 1)
  );
  choose("View", "Show Sidebar");
  check(
    "SET-08",
    "Show Sidebar brings it back",
    eventually(() => hasControl("Hide sidebar"))
  );

  choose("View", "Show Calendar");
  check(
    "SET-08",
    "Show Calendar shows the week",
    eventually(() => calendarShows())
  );
  check(
    "SET-08",
    "the item then reads Hide Calendar",
    eventually(() => itemsTitled(menuBar(), "View", "Hide Calendar").length === 1)
  );
  choose("View", "Hide Calendar");
  check(
    "SET-08",
    "Hide Calendar goes back to the page",
    eventually(() => !calendarShows())
  );

  // Full screen animates, and AppKit ignores a second toggle, or a minimise, until it has finished,
  // which is a moment after the window has its new size.
  const FINISH_ANIMATING_SECONDS = "2";
  choose("Window", "Toggle Full Screen");
  check(
    "SET-08",
    "Toggle Full Screen fills the screen",
    eventually(() => windowState().fullscreen && fillsScreen())
  );
  spawnSync("sleep", [FINISH_ANIMATING_SECONDS]);
  choose("Window", "Toggle Full Screen");
  check(
    "SET-08",
    "choosing it again leaves full screen",
    eventually(() => !windowState().fullscreen && !fillsScreen())
  );
  spawnSync("sleep", [FINISH_ANIMATING_SECONDS]);
  choose("Window", "Minimize");
  check(
    "SET-08",
    "Minimize minimises the window",
    eventually(() => windowState().minimized)
  );
  windowState("normal");
  check(
    "SET-08",
    "the window comes back",
    eventually(() => !windowState().minimized)
  );

  // PROD-06
  const visibleBefore = visiblePids();
  choose("Pikos", "Settings…");
  drive("click", "General", "button");
  check(
    "PROD-06",
    "Settings shows General's Feedback",
    eventually(() => settingsHeadings()?.includes("Feedback") ?? false)
  );
  check(
    "PROD-06",
    "Pikos Verify is in front first",
    eventually(() => frontApp().pid === pid)
  );
  drive("click", "Open log", "button");
  check(
    "PROD-06",
    "another app comes to the front with the log",
    eventually(() => frontApp().pid !== pid)
  );
  const opener = frontApp();
  const isAnotherApp = opener.pid !== pid;
  check(
    "PROD-06",
    `${isAnotherApp ? opener.name : "the app in front"} has pikos.log open`,
    isAnotherApp && eventually(() => holdsOpen(opener.pid, LOG))
  );
  check("PROD-06", "no failure to open it is logged", !logText().includes("open log file failed"));
  if (isAnotherApp && !visibleBefore.includes(opener.pid)) {
    spawnSync("kill", [String(opener.pid)]);
  }
  drive("key", "Escape");

  // INST-01. The client is compiled in, so a shell without it builds an app that hides Google.
  const hasGoogleClient = Boolean(
    process.env["PIKOS_GOOGLE_CLIENT_ID"] && process.env["PIKOS_GOOGLE_CLIENT_SECRET"]
  );
  check(
    "INST-01",
    "the shell has PIKOS_GOOGLE_CLIENT_ID and PIKOS_GOOGLE_CLIENT_SECRET to build with",
    hasGoogleClient
  );
  choose("Pikos", "Settings…");
  drive("click", "Calendar accounts", "button");
  drive("click", "Add account", "button");
  check(
    "INST-01",
    "Add account offers Google Calendar, enabled",
    eventually(() =>
      evaluate(
        `const google = [...document.querySelectorAll('[role="dialog"] button')]
           .find((button) => button.textContent.includes("Google Calendar"));
         return google !== undefined && !google.disabled
           && google.textContent.includes("Sign in with your Google account");`
      )
    )
  );
  drive("key", "Escape");
  drive("key", "Escape");

  // About goes last: its panel stays open over the window until the app quits.
  const windows = choose("Pikos", about);
  const expected = aboutLine();
  check(
    "SET-08",
    `About shows ${expected}`,
    windows.some((window) => window.text.includes(expected))
  );
  check("SET-08", "the same process kept going", pidOf(drive("wait")) === pid);
});
