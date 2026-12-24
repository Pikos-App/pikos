// What every scripts/verify-*.mjs shares: driving Pikos Verify through scripts/verify-desktop.mjs,
// reporting each check against its QA row, and cleaning up after the run.

import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DRIVE = fileURLToPath(new URL("../verify-desktop.mjs", import.meta.url));
export const DATA = join(homedir(), "Library", "Application Support", "app.pikos.desktop.verify");
export const DB = join(DATA, "default.sqlite");
export const LOG = join(homedir(), "Library", "Logs", "app.pikos.desktop.verify", "pikos.log");
export const APP = fileURLToPath(
  new URL(
    "../../apps/desktop/src-tauri/target/debug/bundle/macos/Pikos Verify.app",
    import.meta.url
  )
);
export const BINARY = join(APP, "Contents", "MacOS", "pikos");

let failed = 0;

export function drive(...args) {
  const run = spawnSync(process.execPath, [DRIVE, ...args], { encoding: "utf8" });
  if (run.status !== 0) {
    const how = run.signal ? `on ${run.signal}` : `with status ${run.status}`;
    const said = (run.stderr || run.stdout).trim() || "nothing";
    throw new Error(`verify-desktop ${args.join(" ")} exited ${how}, and said: ${said}`);
  }
  return run.stdout.trim();
}

/** Whether the window is as big as macOS lets a full-screen one be: a display with a notch keeps the
 *  strip beside it, so there the window stops short of the screen's height. */
export function fillsScreen() {
  const fills = "innerWidth === screen.width && innerHeight >= screen.availHeight";
  return drive("eval", `return ${fills};`) === "true";
}

export function pidOf(waitOutput) {
  const match = /^pid (\d+),/.exec(waitOutput);
  if (!match) throw new Error(`no pid in: ${waitOutput}`);
  return Number(match[1]);
}

/** True once `test` passes within `seconds`. A relaunched app opens its workspace a moment before
 *  a first launch's tutorial is planted, and a check made in that moment failed on a good run. */
export function eventually(test, seconds = 15) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    if (test()) return true;
    if (Date.now() > until) return false;
    spawnSync("sleep", ["0.25"]);
  }
}

export function check(row, what, ok) {
  console.log(`${ok ? "✓" : "✗"} ${row} ${what}`);
  if (!ok) failed++;
}

/** Runs the rows, then removes Pikos Verify and its data whatever happened, and exits 0 only when
 *  every check passed. */
export function runRows(rows) {
  try {
    rows();
  } catch (error) {
    console.error(`✗ ${error.message}`);
    failed++;
  } finally {
    spawnSync(process.execPath, [DRIVE, "cleanup"], { stdio: "inherit" });
  }

  console.log(failed ? `${failed} check(s) failed` : "Every row passes.");
  process.exit(failed ? 1 : 0);
}
