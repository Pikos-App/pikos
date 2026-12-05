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
