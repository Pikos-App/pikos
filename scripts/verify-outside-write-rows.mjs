#!/usr/bin/env node
// qa: CLI-09
// Drives the QA row about another process writing the workspace while the app is open, on Pikos
// Verify:
//
//   CLI-09  with the app open and idle, `pikos add` from the CLI shows in the list on its own, and
//           the list keeps its scroll position and selection; then a minute of typing and a spell
//           idle never reload the list
//
//   node scripts/verify-outside-write-rows.mjs
//
// It launches a fresh Pikos Verify with seeded pages (scripts/verify-desktop.mjs, which builds it)
// and cleans up after itself. Exit 0 when every check passes.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { check, DB, drive, eventually, LOG, runRows } from "./lib/verify-rows.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TITLE = "outside check";
const LIST = '[role="group"][aria-label="Inbox"]';
const SELECTED_ROW = "[data-page-list-item][aria-current=true]";
/** The line the app logs each time an outside write reloads the list. */
const RELOAD_LINE = "external workspace change detected";
const TYPING_SECONDS = 60;
const IDLE_SECONDS = 30;

function reloads() {
  const log = existsSync(LOG) ? readFileSync(LOG, "utf8") : "";
  return log.split(RELOAD_LINE).length - 1;
}

/** The list's scroll offset, the selected row's page and a marker that a webview reload would
 *  clear, read in one go. */
function listState() {
  return JSON.parse(
    drive(
      "eval",
      `const list = document.querySelector('${LIST}');
       return {
         scrollTop: list.scrollTop,
         selected: document.querySelector('${SELECTED_ROW}')?.dataset.pageId ?? null,
         marked: window.__outsideWriteMark === true,
       };`
    )
  );
}

/** Scrolls the list part way down and selects a row that is on screen there. */
function scrollAndSelect() {
  return drive(
    "eval",
    `const list = document.querySelector('${LIST}');
     list.scrollTop = 300;
     await new Promise((done) => setTimeout(done, 300));
     const top = list.getBoundingClientRect().top + 100;
     const row = [...list.querySelectorAll('[data-page-list-item]')]
       .find((r) => r.getBoundingClientRect().top > top);
     row.click();
     await new Promise((done) => setTimeout(done, 500));
     list.scrollTop = 300;
     window.__outsideWriteMark = true;
     return row.dataset.pageId;`
  );
}

/** Whether the list holds a row with that title, found by scrolling through the virtual list. */
function listHasRow(title) {
  return (
    drive(
      "eval",
      `const list = document.querySelector('${LIST}');
       for (let top = 0; top <= list.scrollHeight; top += 200) {
         list.scrollTop = top;
         await new Promise((done) => setTimeout(done, 120));
         const rows = [...list.querySelectorAll('[data-page-list-item]')];
         if (rows.some((r) => r.getAttribute('aria-label') === ${JSON.stringify(title)})) return true;
       }
       return false;`
    ) === "true"
  );
}

function addFromTheCli() {
  return spawnSync(
    "cargo",
    ["run", "--quiet", "--release", "-p", "pikos-cli", "--", "add", TITLE, "--db", DB],
    { cwd: ROOT, encoding: "utf8" }
  );
}

function sleep(seconds) {
  spawnSync("sleep", [String(seconds)]);
}

runRows(() => {
  console.log(drive("launch", "--pages", "300"));
  drive("wait");

  const openInbox = `const inbox = [...document.querySelectorAll('button')]
    .find((b) => b.textContent.startsWith('Inbox'));
  inbox?.click();
  return Boolean(document.querySelector('${LIST}'));`;

  check(
    "CLI-09",
    "the Inbox opens",
    eventually(() => drive("eval", openInbox) === "true")
  );
  const selected = scrollAndSelect();
  const before = listState();
  check("CLI-09", "a row is selected part way down the list", before.selected === selected);

  const added = addFromTheCli();
  check("CLI-09", "the CLI adds the page", added.status === 0);
  check(
    "CLI-09",
    "the app reloads on its own",
    eventually(() => reloads() === 1, 5)
  );
  const after = listState();
  check("CLI-09", "the list keeps its scroll position", after.scrollTop === before.scrollTop);
  check("CLI-09", "the list keeps its selection", after.selected === before.selected);
  check("CLI-09", "the window reloads its data, not itself", after.marked);

  drive("click", "Page content", "textbox");
  for (let second = 0; second < TYPING_SECONDS; second += 2) {
    drive("type", "typing ");
    sleep(2);
  }
  sleep(IDLE_SECONDS);
  check("CLI-09", "typing and idling never reload the list", reloads() === 1);
  const settled = listState();
  check("CLI-09", "the list is still where it was", settled.scrollTop === before.scrollTop);
  check("CLI-09", "the selection is still there", settled.selected === before.selected);

  // Last, since finding the row scrolls the virtual list away from the selection.
  check("CLI-09", "the CLI's page shows in the list", listHasRow(TITLE));
});
