#!/usr/bin/env node
// Scrolls and drags the calendar at every density, scrolls and types in pages of 5,000 and 20,000
// words, and scrolls the list and opens Quick Add and search with the interface text at 150% and
// 200%, in the real app's window, and fails when frames go missing.
//
//   node scripts/check-frames.mjs     about five minutes; prints one line per gesture, or fails
//
// It launches the benchmark app (apps/marketing/scripts/benchmark-app.mjs, which builds it) on a
// scratch 20,000-page workspace, whose weeks hold about sixty blocks, and plays each gesture out
// frame by frame, five times over: apps/desktop/src/bench/frames.ts. Every drag ends in a drop
// that saves, and every burst of typing in a pause that saves, so both are in the figures.
//
// The bars come from a 60 Hz screen, which has a frame every 16.7 ms:
//   late      a frame more than 25 ms after the last one, one and a half frames: a refresh went by
//             with nothing new. One alone is hard to see and a run of them is a stutter, so 5% of
//             frames may be late. A frame that takes a dragged block into another day redraws the
//             week, and may miss the one refresh without counting.
//   longest   under 50 ms between any two frames while something moves, those redraws included:
//             never two refreshes missed in a row, which is where a hitch shows.
//   press,    under 100 ms between any two frames as a block is picked up and once it's let go, as a
//   drop,     panel opens, and at each step of the text size keys, which redraws every word.
//   step      Nothing follows the pointer at those moments, so they're held to the bar every action
//             has (PKOS-0133), not to a frame's.
// Each is the median of the five passes: code that's slow is slow in every pass, and another
// program taking the machine for a moment isn't. A gesture that moved nothing fails too. A build
// running all the while slows every pass, so run it at rest; a failure names the load it ran under.
//
// On 2026-12-23, on an M2 at rest, over two runs: a scroll had none of its frames late and 18 to
// 23 ms at the longest, typing none and 18 to 21 ms, a drag 0 to 1% and 26 to 41 ms, its longest
// being the week's redraw, a press 38 to 58 ms and a drop 52 to 61. At large text a list scroll had
// 0 to 1% late, a panel opened in 37 to 68 ms, and a text size step took 53 to 60.
//
// It times the app's own frames, so three things stay a person's: a trackpad scroll that outruns
// what's painted, which the system moves by itself, the highlight that follows a real pointer down
// the sidebar, which a script can't raise, and a costly blur or shadow, which the graphics
// process draws and these figures mostly miss.
//
// qa: PERF-02, PERF-04, SET-04

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism, loadavg, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PAGES = 20_000;
const LATE_MS = 25;
const LONGEST_MS = 50;
const ACTION_MS = 100;
const LATE_SHARE = 0.05;
const DENSITIES = 6;
const LONG_PAGES = 2;
const LARGE_SIZES = 2;
const TEXT_SIZES = 6;
/** The least a pass has to have moved to count: places a dragged block was drawn at, letters typed. */
const LEAST_MOVED = { drag: 20, type: 30 };

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** The share of frames late, less the one each redraw of the week may miss. The redraw is drawn on
 *  the frame that asked for it or the next. */
function lateShare({ gapsMs, redraws = [] }) {
  const isLate = (frame) => gapsMs[frame] > LATE_MS;
  const allowed = new Set(redraws.map((frame) => (isLate(frame) ? frame : frame + 1)));
  const late = gapsMs.filter((_, frame) => isLate(frame) && !allowed.has(frame));
  return late.length / gapsMs.length;
}

/** One gesture's figures, and what's wrong with them. */
export function judge(name, passes, leastMoved) {
  const late = median(passes.map(lateShare));
  const longest = median(passes.map((pass) => Math.max(...pass.gapsMs)));
  const percent = (share) => `${Math.round(share * 100)}%`;
  const figures = [`late ${percent(late)}`, `longest ${Math.round(longest)} ms`];
  const problems = [];
  if (passes.some((pass) => pass.moved < leastMoved)) {
    problems.push(`a pass moved ${Math.min(...passes.map((p) => p.moved))}, not ${leastMoved}`);
  }
  if (late > LATE_SHARE) {
    problems.push(`${percent(late)} of frames late, over ${percent(LATE_SHARE)}`);
  }
  if (longest >= LONGEST_MS) {
    problems.push(`${Math.round(longest)} ms between two frames, not under ${LONGEST_MS} ms`);
  }

  const actions = {};
  if (passes[0].pressGapMs !== undefined) {
    actions.press = median(passes.map((pass) => pass.pressGapMs));
  }
  if (passes[0].dropGapsMs !== undefined) {
    actions.drop = median(passes.map((pass) => Math.max(...pass.dropGapsMs)));
  }
  for (const [action, ms] of Object.entries(actions)) {
    figures.push(`${action} ${Math.round(ms)} ms`);
    if (ms >= ACTION_MS) {
      problems.push(`${Math.round(ms)} ms for the ${action}, not under ${ACTION_MS} ms`);
    }
  }

  return { figures: figures.join(", "), name, problems };
}

/** The text size keys held: each step redraws every word in the window, so each is held to the bar
 *  an action has. */
function judgeSteps(name, passes) {
  const longest = median(passes.map((pass) => Math.max(...pass.gapsMs)));
  const problems = [];
  if (passes.some((pass) => pass.moved < TEXT_SIZES)) {
    problems.push(`a pass drew ${Math.min(...passes.map((p) => p.moved))} of ${TEXT_SIZES} sizes`);
  }
  if (longest >= ACTION_MS) {
    problems.push(`${Math.round(longest)} ms for a step, not under ${ACTION_MS} ms`);
  }

  return { figures: `slowest step ${Math.round(longest)} ms`, name, problems };
}

/** Every gesture in one launch's report. Throws when the launch broke off or skipped any. */
export function judgeReport(report) {
  if (report.error) throw new Error(`the session broke off: ${report.error}`);
  const calendar = report.calendarFrames ?? [];
  const pages = report.pageFrames ?? [];
  const textSizes = report.textSizeFrames ?? [];
  const steps = report.textSizeSteps ?? [];
  if (calendar.length !== DENSITIES || pages.length !== LONG_PAGES) {
    throw new Error(
      `the session timed ${calendar.length} of ${DENSITIES} densities and ${pages.length} of ${LONG_PAGES} long pages`
    );
  }
  if (textSizes.length !== LARGE_SIZES || steps.length === 0) {
    throw new Error(
      `the session timed ${textSizes.length} of ${LARGE_SIZES} large text sizes and ${steps.length} runs through the sizes`
    );
  }

  const gestures = [];
  for (const { density, drag, scroll, scrollablePx } of calendar) {
    // The densest day can fit the window whole, which leaves nothing to scroll.
    const fits = density === calendar[0].density && scrollablePx === 0;
    if (!fits) {
      const least = Math.max(1, scrollablePx * 0.9);
      gestures.push(judge(`calendar at ${density}, scroll`, scroll, least));
    }
    gestures.push(judge(`calendar at ${density}, drag`, drag, LEAST_MOVED.drag));
  }
  for (const { scroll, type, words } of pages) {
    const name = `${words.toLocaleString("en-US")}-word page`;
    gestures.push(judge(`${name}, scroll`, scroll, 5_000));
    gestures.push(judge(`${name}, type`, type, LEAST_MOVED.type));
  }

  for (const { list, quickAdd, scale, search } of textSizes) {
    const name = `text at ${scale * 100}%`;
    gestures.push(judge(`${name}, list scroll`, list, 5_000));
    gestures.push(judge(`${name}, open Quick Add`, quickAdd, 1));
    gestures.push(judge(`${name}, open search`, search, 1));
  }
  gestures.push(judgeSteps("text size keys held", steps));

  return gestures;
}

function main() {
  const work = mkdtempSync(join(tmpdir(), "pikos-frames-"));
  const reports = join(work, "reports.json");
  let code = 1;
  try {
    const bench = spawnSync(
      process.execPath,
      [
        join(ROOT, "apps/marketing/scripts/benchmark-app.mjs"),
        "--quick",
        "--only",
        "calendarframes,pageframes,textframes",
        "--sizes",
        String(PAGES),
        "--reports",
        reports,
      ],
      { cwd: ROOT, stdio: "inherit" }
    );
    if (bench.status !== 0) throw new Error("the app session didn't finish");

    const gestures = judgeReport(JSON.parse(readFileSync(reports, "utf8")).sizes[PAGES][0]);
    for (const { figures, name, problems } of gestures) {
      console.log(`${problems.length === 0 ? "✓" : "✗"} ${name}: ${figures}`);
      for (const problem of problems) console.error(`    ${problem}`);
    }
    if (gestures.every((gesture) => gesture.problems.length === 0)) {
      code = 0;
    } else {
      const load = loadavg()[0].toFixed(1);
      console.error(
        `check-frames: the machine's load was ${load} on ${availableParallelism()} cores; above about half of them, stop what else is running and run it again`
      );
    }
  } catch (e) {
    console.error(`check-frames: ${e.message}`);
  } finally {
    rmSync(work, { force: true, recursive: true });
  }
  process.exit(code);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
