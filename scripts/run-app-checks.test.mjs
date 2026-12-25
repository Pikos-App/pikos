import assert from "node:assert/strict";
import { test } from "node:test";

import { choose, parseArgs, rowsClaimed, standing } from "./run-app-checks.mjs";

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

/** Commits are numbers in order; `changes` holds the ones that reach each script's rows. */
const reachedAt = (changes) => (check, commit) => {
  const isReached = (changes[check.script] ?? []).some((change) => change > commit);
  return isReached ? check.rows : [];
};
const states = (passes, base, changes) =>
  standing(checks, passes, base, reachedAt(changes)).map((check) => check.state);

test("a check is needed only while a change since the release reaches a row it takes", () => {
  assert.deepEqual(states({}, 1, { a: [3] }), ["needed", "unneeded"]);
  assert.deepEqual(states({}, 5, { a: [3] }), ["unneeded", "unneeded"]);
});

test("a pass lasts until a change reaches its rows again, whatever else changes", () => {
  const passes = { a: { commit: 4 } };
  assert.deepEqual(states(passes, 1, { a: [3], b: [6] }), ["passed", "needed"]);
  assert.deepEqual(states(passes, 1, { a: [3, 6] }), ["needed", "unneeded"]);
});

test("a major release needs every check, and takes a pass nothing has reached since", () => {
  assert.deepEqual(states({ a: { commit: 4 } }, null, {}), ["passed", "needed"]);
});

test("a mistyped argument stops rather than running the wrong checks", () => {
  assert.deepEqual(parseArgs(["WIN-11", "--list"]).rows, ["WIN-11"]);
  assert.throws(() => parseArgs(["win-11"]), /unknown argument: win-11/);
  assert.throws(() => parseArgs(["--since"]), /unknown argument: --since/);
});
