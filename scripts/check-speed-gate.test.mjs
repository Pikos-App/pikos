import assert from "node:assert/strict";
import { test } from "node:test";

import { longPageProblems } from "./check-speed-gate.mjs";

const op = (ms) => ({ max: ms, ms, p99: ms, runs: 7 });
const page = (shape, words, times) => ({
  enter: op(400),
  findFirst: op(times.findFirst),
  key: op(times.key),
  open: op(times.open),
  shape,
  words,
});
const under = { findFirst: 109, key: 40, open: 90 };

test("a 500,000-word page under every bar passes, whatever Enter costs", () => {
  const data = {
    longPage: [page("prose", 500_000, { ...under, open: 141 }), page("log", 500_000, under)],
  };
  assert.deepEqual(longPageProblems(data), []);
});

test("each bar a shape misses is named, and a shorter page over a bar is not held", () => {
  const data = {
    longPage: [
      page("prose", 20_000, { findFirst: 500, key: 500, open: 500 }),
      page("prose", 500_000, { ...under, key: 95, open: 170 }),
      page("log", 500_000, { ...under, findFirst: 120 }),
    ],
  };
  assert.deepEqual(longPageProblems(data), [
    "open on a 500,000-word prose page: 170 ms, not under 160 ms",
    "key on a 500,000-word prose page: 95 ms, not under 90 ms",
    "findFirst on a 500,000-word log page: 120 ms, not under 120 ms",
  ]);
});

test("a record with no long pages, or one missing a time, fails rather than passes", () => {
  assert.deepEqual(longPageProblems({ sizes: [] }), ["no long page of 500,000 words"]);
  const missing = page("prose", 500_000, under);
  delete missing.key;
  assert.deepEqual(longPageProblems({ longPage: [missing] }), ["no key on the prose page"]);
});
