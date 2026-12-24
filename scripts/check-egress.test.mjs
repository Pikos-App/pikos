import assert from "node:assert/strict";
import { test } from "node:test";

import { sessionProblems } from "./check-egress.mjs";

const launch = {
  captureCommitMs: [40],
  captureOpenMs: [20],
  completeMs: [30],
  ipcHopMs: [1],
  ipcWindowMs: [4],
  openDirectMs: [30],
  openHoveredMs: [20],
  renameMs: [30],
  scrollMs: [60],
  searchMs: [30],
  switchColdMs: [40],
  switchSmartColdMs: [40],
  switchWarmMs: [30],
  weekColdMs: [50],
  weekWarmMs: [40],
};
const page = {
  enterMs: [9],
  findFirstMs: [9],
  keyMs: [9],
  openMs: [90],
  shape: "prose",
  words: 20_000,
};
const longPage = [{ longPage: [page] }];

test("a session that ran every step has nothing to say", () => {
  assert.deepEqual(sessionProblems({ longPage, sizes: { 2000: [launch] } }), []);
});

test("a launch that broke off at the scroll names the error and every step it never reached", () => {
  const { openDirectMs, openHoveredMs, searchMs, switchColdMs, switchSmartColdMs, switchWarmMs } =
    launch;
  const broken = {
    error: "timed out waiting for rows at 10672px",
    openDirectMs,
    openHoveredMs,
    searchMs,
    switchColdMs,
    switchSmartColdMs,
    switchWarmMs,
  };
  assert.deepEqual(sessionProblems({ longPage, sizes: { 2000: [broken] } }), [
    "the 2000-page launch broke off: timed out waiting for rows at 10672px",
    "the 2000-page launch has no figures for scrollMs, renameMs, completeMs, weekColdMs, weekWarmMs, captureOpenMs, captureCommitMs, ipcHopMs, ipcWindowMs",
  ]);
});

test("a step that ran no times is missing, with no error to go by", () => {
  const sizes = { 2000: [{ ...launch, renameMs: [] }] };
  assert.deepEqual(sessionProblems({ longPage, sizes }), [
    "the 2000-page launch has no figures for renameMs",
  ]);
});

test("long pages are held to the same, and no launch at all is a problem", () => {
  assert.deepEqual(
    sessionProblems({
      longPage: [{ error: "timed out", longPage: [{ ...page, keyMs: [] }] }, {}],
      sizes: { 2000: [launch] },
    }),
    [
      "the long page launch broke off: timed out",
      "the 20000-word prose page has no keyMs",
      "the long page launch opened no long page",
    ]
  );
  assert.deepEqual(sessionProblems({ longPage: [], sizes: {} }), [
    "no launch drove the workspace",
    "no launch opened the long pages",
  ]);
});
