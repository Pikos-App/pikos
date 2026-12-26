import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

import { isBenchApp, isScreenLocked, stampBenchApp, unreportedSizes } from "./bench-app.mjs";

function builtApp() {
  const app = join(mkdtempSync(join(tmpdir(), "bench-app-")), "pikos");
  writeFileSync(app, "bench build");
  utimesSync(app, 1_000, 1_000);
  return app;
}

test("a bench build is the bench app once stamped", () => {
  const app = builtApp();
  expect(isBenchApp(app)).toBe(false);

  stampBenchApp(app);

  expect(isBenchApp(app)).toBe(true);
});

test("a plain build at the same path after a bench build is not the bench app", () => {
  const app = builtApp();
  stampBenchApp(app);

  writeFileSync(app, "release build");
  utimesSync(app, 2_000, 2_000);

  expect(isBenchApp(app)).toBe(false);
});

test("a size is unreported only when none of its launches reported", () => {
  const reports = new Map([
    [2_000, [{ error: "exited without a report after 0 s" }, { launch: { firstRow: 120 } }]],
    [200_000, [{ error: "exited without a report after 0 s" }]],
    [500_000, []],
  ]);

  expect(unreportedSizes(reports)).toEqual([200_000, 500_000]);
});

test("no binary is not the bench app", () => {
  expect(isBenchApp(join(tmpdir(), "no-such-pikos-binary"))).toBe(false);
});

test("the screen is locked only while the session says so", () => {
  const session = (value) => `<dict><key>CGSSessionScreenIsLocked</key>\n\t\t\t<${value}/></dict>`;

  expect(isScreenLocked(session("true"))).toBe(true);
  expect(isScreenLocked(session("false"))).toBe(false);
  expect(isScreenLocked("<dict><key>kCGSSessionOnConsoleKey</key><true/></dict>")).toBe(false);
});
