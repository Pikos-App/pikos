#!/usr/bin/env node
// qa: EXP-10, TRASH-09
// Drives the two QA rows that restart the app, on Pikos Verify, and checks each in the database as
// well as on screen:
//
//   TRASH-09  after Delete All Data the app comes back as a fresh install: a page made before is
//             gone, the tutorial is back, and the process is a new one
//   EXP-10    after Restore and restart the app reopens into the restored workspace: a page made
//             after the backup is gone, and the process is a new one
//
//   node scripts/verify-restart-rows.mjs
//
// It launches a fresh Pikos Verify (scripts/verify-desktop.mjs, which builds it), takes the window
// to the front while it runs, and cleans up after itself. EXP-10 needs a backup to restore, and the
// app makes one only before a migration or an import, whose file picker is native, so this copies
// the workspace into its backups folder under a name the app lists. Exit 0 when both rows pass.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const DRIVE = fileURLToPath(new URL("./verify-desktop.mjs", import.meta.url));
const DATA = join(homedir(), "Library", "Application Support", "app.pikos.desktop.verify");
const DB = join(DATA, "default.sqlite");
const TUTORIAL_TITLE = "Welcome to Pikos 👋";

let failed = 0;

function drive(...args) {
  const run = spawnSync(process.execPath, [DRIVE, ...args], { encoding: "utf8" });
  if (run.status !== 0) {
    throw new Error(`verify-desktop ${args.join(" ")} failed:\n${run.stderr || run.stdout}`);
  }
  return run.stdout.trim();
}

function pidOf(waitOutput) {
  const match = /^pid (\d+),/.exec(waitOutput);
  if (!match) throw new Error(`no pid in: ${waitOutput}`);
  return Number(match[1]);
}

/** How many pages carry this exact title, read from Pikos Verify's own workspace and nothing else. */
function pagesTitled(title) {
  if (!DB.startsWith(DATA)) throw new Error(`refusing to read ${DB}`);
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    return db.prepare("SELECT count(*) AS n FROM pages WHERE title = ?").get(title).n;
  } finally {
    db.close();
  }
}

function foldersNamed(name) {
  if (!DB.startsWith(DATA)) throw new Error(`refusing to read ${DB}`);
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    return db.prepare("SELECT count(*) AS n FROM folders WHERE name = ?").get(name).n;
  } finally {
    db.close();
  }
}

/** True once `test` passes within `seconds`. A relaunched app opens its workspace a moment before
 *  a first launch's tutorial is planted, and a check made in that moment failed on a good run. */
function eventually(test, seconds = 15) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    if (test()) return true;
    if (Date.now() > until) return false;
    spawnSync("sleep", ["0.25"]);
  }
}

function check(row, what, ok) {
  console.log(`${ok ? "✓" : "✗"} ${row} ${what}`);
  if (!ok) failed++;
}

function addPage(title) {
  drive("menu", "new_page");
  drive("type", title);
  drive("key", "Enter");
}

function openDataSettings() {
  drive("menu", "settings");
  drive("click", "Your data");
}

/** The workspace as it is now, as a backup the app lists on the Your data screen. */
function backUpForRestore() {
  const dir = join(DATA, "backups");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "pre-import-verify-exp10.sqlite");
  rmSync(file, { force: true });
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
  } finally {
    db.close();
  }
  if (!existsSync(file)) throw new Error(`the backup ${file} wasn't written`);
}

try {
  console.log(drive("launch"));
  let pid = pidOf(drive("wait"));

  // TRASH-09
  addPage("TRASH-09 marker");
  check(
    "TRASH-09",
    "the marker page is saved before the delete",
    pagesTitled("TRASH-09 marker") === 1
  );
  drive("menu", "new_folder");
  drive("type", "TRASH-09 folder");
  drive("key", "Enter");
  check(
    "TRASH-09",
    "the marker folder is saved before the delete",
    eventually(() => foldersNamed("TRASH-09 folder") === 1)
  );
  openDataSettings();
  drive("click", "Delete", "button");
  drive("type", "delete");
  drive("click", "Delete everything", "button");
  const afterDelete = pidOf(drive("wait", "--restart-from", String(pid)));
  check("TRASH-09", `the app relaunched (pid ${pid} → ${afterDelete})`, afterDelete !== pid);
  check("TRASH-09", "the marker page is gone", pagesTitled("TRASH-09 marker") === 0);
  check("TRASH-09", "the marker folder is gone", foldersNamed("TRASH-09 folder") === 0);
  check(
    "TRASH-09",
    "the tutorial is back",
    eventually(() => pagesTitled(TUTORIAL_TITLE) === 1)
  );
  check(
    "TRASH-09",
    "the screen shows the tutorial and not the marker",
    eventually(() => {
      const screen = drive("read");
      return screen.includes(TUTORIAL_TITLE) && !screen.includes("TRASH-09 marker");
    })
  );
  pid = afterDelete;

  // EXP-10
  backUpForRestore();
  addPage("EXP-10 marker");
  check("EXP-10", "the marker page is saved after the backup", pagesTitled("EXP-10 marker") === 1);
  openDataSettings();
  drive("click", "Restore the backup from", "button");
  drive("click", "Restore and restart", "button");
  const afterRestore = pidOf(drive("wait", "--restart-from", String(pid)));
  check("EXP-10", `the app restarted (pid ${pid} → ${afterRestore})`, afterRestore !== pid);
  check(
    "EXP-10",
    "the marker page made after the backup is gone",
    pagesTitled("EXP-10 marker") === 0
  );
  check(
    "EXP-10",
    "the restored workspace still holds its pages",
    pagesTitled(TUTORIAL_TITLE) === 1
  );
  check("EXP-10", "the screen doesn't show the marker", !drive("read").includes("EXP-10 marker"));
} catch (error) {
  console.error(`✗ ${error.message}`);
  failed++;
} finally {
  spawnSync(process.execPath, [DRIVE, "cleanup"], { stdio: "inherit" });
}

console.log(failed ? `${failed} check(s) failed` : "Both rows pass.");
process.exit(failed ? 1 : 0);
