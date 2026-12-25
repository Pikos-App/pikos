import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";

/** Every tauri build of the desktop app writes the same binary, so a QA or release build can be
 *  sitting where the bench app was. Launched, that app ignores the bench and opens its own
 *  workspace until the launch times out. The stamp holds the binary's time as the bench built it,
 *  so any later build at that path no longer matches. */
const stampPath = (app) => `${app}.bench`;

export function isBenchApp(app) {
  if (!existsSync(app) || !existsSync(stampPath(app))) return false;

  return readFileSync(stampPath(app), "utf8") === String(statSync(app).mtimeMs);
}

export function stampBenchApp(app) {
  writeFileSync(stampPath(app), String(statSync(app).mtimeMs));
}

/** The sizes none of whose launches reported. Written out, they would replace the published
 *  figures with empty ones. */
export function unreportedSizes(reports) {
  return [...reports]
    .filter(([, launches]) => !launches.some((r) => r.launch != null))
    .map(([pages]) => pages);
}

/** Whether the Mac's session, as `ioreg -a` prints it, is behind the lock screen. */
export function isScreenLocked(session) {
  return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(session);
}

/** A locked Mac draws no windows, so every launch would wait out its timeout for a first row that
 *  never comes. */
export function stopIfScreenLocked() {
  const session = execFileSync("ioreg", ["-n", "Root", "-d1", "-a"], { encoding: "utf8" });
  if (!isScreenLocked(session)) return;

  console.error(
    "The screen is locked, so the app can't draw and nothing can be timed. Unlock the Mac, keep its display on, and run this again."
  );
  process.exit(1);
}
