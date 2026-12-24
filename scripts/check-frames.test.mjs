import assert from "node:assert/strict";
import { test } from "node:test";

import { judge, judgeReport } from "./check-frames.mjs";

const smooth = { gapsMs: Array(60).fill(17), moved: 500 };
const withGaps = (...gaps) => ({
  ...smooth,
  gapsMs: [...smooth.gapsMs.slice(gaps.length), ...gaps],
});
const problems = (passes, leastMoved = 1) => judge("it", passes, leastMoved).problems;
const five = (pass) => Array(5).fill(pass);

test("smooth passes are fine, and so is one bad pass among them", () => {
  assert.deepEqual(problems(five(smooth)), []);
  assert.deepEqual(problems([...Array(4).fill(smooth), withGaps(80, 80, 80, 80)]), []);
});

test("a run of late frames fails, though none alone is long", () => {
  assert.deepEqual(problems(five(withGaps(33, 33, 33, 33))), ["7% of frames late, over 5%"]);
});

test("two frames missed in a row fail", () => {
  assert.deepEqual(problems(five(withGaps(50))), ["50 ms between two frames, not under 50 ms"]);
});

const drag = { ...withGaps(40, 40, 40, 40), dropGapsMs: [70], pressGapMs: 60 };

test("a week redrawn for a new day may miss one refresh, and never two", () => {
  const spaced = Array.from({ length: 60 }, (_, frame) => (frame % 10 === 5 ? 40 : 17));
  const redraws = [4, 14, 25, 35, 44, 55];
  assert.deepEqual(problems(five({ ...drag, gapsMs: spaced, redraws })), []);
  assert.deepEqual(problems(five({ ...drag, gapsMs: spaced, redraws: [] })), [
    "10% of frames late, over 5%",
  ]);

  const twice = spaced.map((gap, frame) => (frame % 10 === 6 ? 40 : gap));
  assert.deepEqual(problems(five({ ...drag, gapsMs: twice, redraws })), [
    "10% of frames late, over 5%",
  ]);
  assert.deepEqual(problems(five({ ...drag, ...withGaps(55), redraws: [59] })), [
    "55 ms between two frames, not under 50 ms",
  ]);
});

test("a press and a drop are held to the instant bar", () => {
  const slow = { ...smooth, dropGapsMs: [17, 120], pressGapMs: 100 };
  assert.deepEqual(problems(five(slow)), [
    "100 ms for the press, not under 100 ms",
    "120 ms for the drop, not under 100 ms",
  ]);
});

test("a gesture that moved nothing fails however smooth it was", () => {
  assert.deepEqual(problems([...Array(4).fill(smooth), { ...smooth, moved: 0 }], 400), [
    "a pass moved 0, not 400",
  ]);
});

const density = (step, scrollablePx) => ({
  density: step,
  drag: five({ ...smooth, dropGapsMs: [17], pressGapMs: 17 }),
  scroll: five({ ...smooth, moved: scrollablePx }),
  scrollablePx,
});
const report = {
  calendarFrames: [30, 40, 52, 64, 76, 88].map((step, i) => density(step, i * 200)),
  pageFrames: [5_000, 20_000].map((words) => ({
    scroll: five({ ...smooth, moved: 7_200 }),
    type: five({ ...smooth, moved: 30 }),
    words,
  })),
  textSizeFrames: [1.5, 2].map((scale) => ({
    list: five({ ...smooth, moved: 7_200 }),
    quickAdd: five({ ...smooth, moved: 1, pressGapMs: 60 }),
    scale,
    search: five({ ...smooth, moved: 1, pressGapMs: 50 }),
  })),
  textSizeSteps: five({ gapsMs: [17, 57, 17, 60], moved: 6 }),
};
const failing = (changed) =>
  judgeReport({ ...report, ...changed })
    .filter((gesture) => gesture.problems.length > 0)
    .map(({ name, problems }) => [name, ...problems]);

test("only the densest calendar may have nothing to scroll", () => {
  assert.equal(judgeReport(report).length, 22);
  assert.ok(judgeReport(report).every((gesture) => gesture.problems.length === 0));

  const stuck = {
    ...report,
    calendarFrames: report.calendarFrames.map((c) => density(c.density, 0)),
  };
  assert.ok(judgeReport(stuck).some((gesture) => gesture.problems.length > 0));
});

test("a session that broke off or skipped a density throws", () => {
  assert.throws(() => judgeReport({ ...report, error: "timed out" }), /broke off: timed out/);
  assert.throws(
    () => judgeReport({ ...report, calendarFrames: report.calendarFrames.slice(1) }),
    /5 of 6 densities/
  );
});

test("a panel that's slow to open, or never opened, fails", () => {
  const [half, full] = report.textSizeFrames;
  const slow = { ...full, search: five({ ...smooth, moved: 1, pressGapMs: 130 }) };
  assert.deepEqual(failing({ textSizeFrames: [half, slow] }), [
    ["text at 200%, open search", "130 ms for the press, not under 100 ms"],
  ]);
  const shut = { ...full, quickAdd: five({ ...smooth, moved: 0, pressGapMs: 17 }) };
  assert.deepEqual(failing({ textSizeFrames: [half, shut] }), [
    ["text at 200%, open Quick Add", "a pass moved 0, not 1"],
  ]);
});

test("the text size keys fail on a slow step or a size never drawn", () => {
  assert.deepEqual(failing({ textSizeSteps: five({ gapsMs: [17, 110], moved: 6 }) }), [
    ["text size keys held", "110 ms for a step, not under 100 ms"],
  ]);
  assert.deepEqual(failing({ textSizeSteps: five({ gapsMs: [17, 50], moved: 4 }) }), [
    ["text size keys held", "a pass drew 4 of 6 sizes"],
  ]);
  assert.throws(() => judgeReport({ ...report, textSizeFrames: [] }), /0 of 2 large text sizes/);
});
