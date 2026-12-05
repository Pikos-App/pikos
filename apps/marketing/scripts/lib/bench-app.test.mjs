import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

import { isBenchApp, stampBenchApp } from "./bench-app.mjs";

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

test("no binary is not the bench app", () => {
  expect(isBenchApp(join(tmpdir(), "no-such-pikos-binary"))).toBe(false);
});
