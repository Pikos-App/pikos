import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { OUTSIDE_THE_APP, touchesApp } from "./ci-scope.mjs";

const SCRIPT = fileURLToPath(new URL("./ci-scope.mjs", import.meta.url));
const ROOT = join(dirname(SCRIPT), "..");
const SPEED_NUMBERS = "apps/marketing/src/data/app.json";

test("the speed page's numbers and listed scripts, alone or together, don't touch the app", () => {
  assert.equal(touchesApp([SPEED_NUMBERS]), false);
  assert.equal(touchesApp(["scripts/release.sh"]), false);
  assert.equal(touchesApp([SPEED_NUMBERS, "scripts/release.sh", "docs/releasing.md"]), false);
});

test("any other file brings every test back, whatever it comes with", () => {
  for (const file of [
    "apps/desktop/src/main.tsx",
    "apps/marketing/src/pages/speed.astro",
    "crates/pikos-db/src/pages.rs",
    "packages/core/src/index.ts",
    "pnpm-lock.yaml",
    ".github/workflows/ci.yml",
  ]) {
    assert.equal(touchesApp([file]), true, file);
    assert.equal(touchesApp([SPEED_NUMBERS, file]), true, file);
  }
});

test("a script the tests or builds use, a new one, and the rule itself count as the app", () => {
  for (const file of [
    "scripts/e2e-shard.mjs",
    "scripts/rust-gate.sh",
    "scripts/build-recurrence-wasm.sh",
    "scripts/verify.sh",
    "scripts/a-new-script.mjs",
    "scripts/ci-scope.mjs",
    "elsewhere/scripts/release.sh",
  ]) {
    assert.equal(touchesApp([file]), true, file);
  }
});

test("no list of files at all counts as the app", () => {
  assert.equal(touchesApp([]), true);
  assert.equal(execFileSync("node", [SCRIPT], { encoding: "utf8", input: "" }), "true\n");
  assert.equal(
    execFileSync("node", [SCRIPT], { encoding: "utf8", input: `${SPEED_NUMBERS}\n` }),
    "false\n"
  );
});

test("every listed file exists, and no script the tests are run with calls one", () => {
  const workflow = readFileSync(join(ROOT, ".github/workflows/_validate.yml"), "utf8");
  const called = new Set(workflow.match(/scripts\/[\w./-]+\.(?:sh|mjs|py)/g));
  // Verify's own list of checks, which runs whatever changed, and the rule itself, named in a comment.
  called.delete("scripts/verify.sh");
  called.delete("scripts/ci-scope.mjs");
  assert.ok(called.has("scripts/rust-gate.sh"));

  const run = [workflow, ...[...called].map((file) => readFileSync(join(ROOT, file), "utf8"))];
  for (const file of OUTSIDE_THE_APP) {
    assert.ok(existsSync(join(ROOT, file)), `${file} is listed but gone`);
    const name = file.startsWith("scripts/") ? `/${basename(file)}` : file;
    const caller = run.find((text) => text.includes(name));
    assert.equal(caller, undefined, `${file} is listed, but the skipped tests run it`);
  }
});
