import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const BUILT = "2026-03-10T12:00:00Z";
const start = (time) => [
  `[2026-03-10][${time}][INFO][pikos_lib] === Pikos 0.5.1 starting on macos ===`,
  `[2026-03-10][${time}][INFO][pikos_lib::notifications::scheduler] Notification scheduler started`,
];
const conflict = (time) =>
  `[2026-03-10][${time}][WARN][webview] [Keyboard] Conflict for combo Space in scope global`;

function check(lines) {
  const dir = mkdtempSync(join(tmpdir(), "log-clean-"));
  const log = join(dir, "pikos.log");
  writeFileSync(log, `${lines.join("\n")}\n`);

  const app = join(dir, "Pikos Staging.app");
  const binary = join(app, "Contents/MacOS/pikos");
  mkdirSync(join(app, "Contents/MacOS"), { recursive: true });
  writeFileSync(binary, "");
  utimesSync(binary, new Date(BUILT), new Date(BUILT));

  const args = ["scripts/check-log-clean.sh", "--since", "2026-03-10", "--build", app, log];
  const { status, stderr, stdout } = spawnSync("bash", args, { encoding: "utf8" });
  return { output: stdout + stderr, status };
}

test("a warning from a build since replaced doesn't fail the installed one", () => {
  assert.equal(check([...start("11:00:00"), conflict("11:59:59"), ...start("12:00:01")]).status, 0);
});

test("a warning from the installed build fails", () => {
  const { output, status } = check([...start("12:00:01"), conflict("12:00:02")]);

  assert.equal(status, 1);
  assert.match(output, /Conflict for combo Space/);
});

test("a build nobody has opened fails", () => {
  const { output, status } = check(start("11:00:00"));

  assert.equal(status, 1);
  assert.match(output, /hasn't been opened since it was built/);
});

test("notifications switched off and an import's missing image are accounted for", () => {
  const { output, status } = check([
    ...start("12:00:01"),
    "[2026-03-10][12:01:00][WARN][pikos_lib::notifications::macos] un_authorization granted=false error=Notifications are not allowed for this application",
    "[2026-03-10][12:02:00][WARN][webview] [IPC] save_asset failed (NotFound)",
    "[2026-03-10][12:02:00][WARN][webview] [useImport] 1 images in the import couldn't be copied | StorageError(NotFound) from save_asset",
  ]);

  assert.equal(status, 0, output);
});
