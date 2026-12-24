import assert from "node:assert/strict";
import { test } from "node:test";

import { choose, parseArgs, rowsClaimed } from "./run-app-checks.mjs";

const checks = [
  { rows: ["WIN-01", "CAL-28"], script: "a" },
  { rows: ["WIN-11"], script: "b" },
];
const chosen = (wanted) => choose(checks, wanted).map((check) => check.because);

test("a check's rows come from its claim, without the count of tests that share one", () => {
  assert.deepEqual(rowsClaimed("#!/usr/bin/env node\n// qa: SET-08, INST-07:3\n// Drives"), [
    "SET-08",
    "INST-07",
  ]);
});

test("a check runs only for a row that changed, and all of them when nothing narrows it", () => {
  assert.deepEqual(chosen(new Set(["CAL-28", "LIST-01"])), [["CAL-28"], []]);
  assert.deepEqual(chosen(new Set()), [[], []]);
  assert.deepEqual(chosen(null), [["WIN-01", "CAL-28"], ["WIN-11"]]);
});

test("a mistyped argument stops rather than running the wrong checks", () => {
  assert.deepEqual(parseArgs(["WIN-11", "--list"]).rows, ["WIN-11"]);
  assert.throws(() => parseArgs(["win-11"]), /unknown argument: win-11/);
  assert.throws(() => parseArgs(["--since"]), /unknown argument: --since/);
});
