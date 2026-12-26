#!/usr/bin/env node
// Splits the real-writer e2e tests across CI's shards by how long each took, not by count.
// Playwright's --shard deals tests out by count in file order, so a shard that drew a run of
// slow specs took twice as long as one that drew fast ones, and the slowest shard sets the lane.
//
//   node scripts/e2e-shard.mjs list 3/8 > shard.txt   the third shard's tests, for --test-list
//   node scripts/e2e-shard.mjs lanes [--hard-times]   CI's runners for the lane, as a job matrix
//   node scripts/e2e-shard.mjs record results.json    refresh the timings from a merged report,
//                                                     which a run's e2e-results artifact holds
//
// The timings only balance the shards: a test missing from them, like a new one, counts as the
// median and still runs, in exactly one shard.

import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DESKTOP = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/desktop");
const TIMINGS = resolve(DESKTOP, "e2e/shard-timings.json");
const PROJECT = "bridge";
// Playwright reads a test-list line as tokens split on this mark.
const SEPARATOR = " › ";

/** Eight, since the slowest shard sets how long every run waits. */
const SHARDS = 8;
/** Fewer for each hard time, which nobody waits for. */
const HARD_TIME_SHARDS = 4;

/** The local times the everyday run never meets, where a test that counts days or hours from now
 *  breaks: the week's last day, the year's last half hour, and before the day has got going. */
export const HARD_TIMES = [
  { name: "a Saturday", now: "2026-09-19T10:05:00" },
  { name: "New Year's Eve, 11:30pm", now: "2026-12-31T23:30:00" },
  { name: "1am", now: "2026-09-16T01:00:00" },
];

/** One entry per runner. The 20,000-page tests get a runner of their own: each takes over a minute. */
export function lanes({ hardTimes }) {
  const shards = (total) => Array.from({ length: total }, (_, i) => `${i + 1}/${total}`);
  const everyday = [
    ...shards(SHARDS).map((shard) => ({ lane: `shard ${shard}`, now: "", shard })),
    { lane: "large workspace", now: "", shard: "" },
  ];
  if (!hardTimes) return everyday;

  const hard = HARD_TIMES.flatMap(({ name, now }) =>
    shards(HARD_TIME_SHARDS).map((shard) => ({ lane: `${name}, shard ${shard}`, now, shard }))
  );

  return [...everyday, ...hard];
}

/** Each test in a Playwright JSON report, as "file › title path", with its project and duration. */
export function reportTests(report) {
  const found = [];
  const walk = (suite, file, titles) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const seconds = (test.results ?? []).reduce((sum, r) => sum + (r.duration ?? 0), 0) / 1000;
        const path = [file, ...titles, spec.title];
        found.push({ id: path.join(SEPARATOR), path, project: test.projectName, seconds });
      }
    }
    for (const child of suite.suites ?? []) walk(child, file, [...titles, child.title]);
  };
  for (const suite of report.suites ?? []) walk(suite, suite.file, []);
  return found;
}

/**
 * The tests split into `total` shards whose summed times are as even as greedy packing makes
 * them: slowest first, each to the shard with the least so far. Ties break by id, so every
 * shard computes the same split from the same inputs.
 */
export function partition(ids, timings, total) {
  const known = ids
    .map((id) => timings[id])
    .filter((s) => typeof s === "number")
    .sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 1;
  const weighted = ids
    .map((id) => ({ id, seconds: timings[id] ?? median }))
    .sort((a, b) => b.seconds - a.seconds || (a.id < b.id ? -1 : 1));
  const shards = Array.from({ length: total }, () => ({ ids: [], seconds: 0 }));

  for (const test of weighted) {
    const lightest = shards.reduce((min, shard) => (shard.seconds < min.seconds ? shard : min));
    lightest.ids.push(test.id);
    lightest.seconds += test.seconds;
  }

  return shards;
}

function listedTests() {
  const out = execFileSync(
    "pnpm",
    [
      "exec",
      "playwright",
      "test",
      "-c",
      "playwright.bridge.config.ts",
      "--project",
      PROJECT,
      "--list",
      "--reporter=json",
    ],
    {
      cwd: DESKTOP,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
    }
  );
  return reportTests(JSON.parse(out));
}

/** Tests a test list can't name, because Playwright splits each line on "›" and their title holds one. */
export function unnameable(tests) {
  return tests.filter((t) => t.path.some((part) => part.includes("›"))).map((t) => t.id);
}

function listShard(arg) {
  const [index, total] = (arg ?? "").split("/").map(Number);
  const isShard =
    Number.isInteger(index) && Number.isInteger(total) && index >= 1 && index <= total;
  if (!isShard) throw new Error(`Expected a shard like 3/8, got "${arg ?? ""}".`);

  const tests = listedTests();
  const ambiguous = unnameable(tests);
  if (ambiguous.length) {
    throw new Error(
      `No shard would run these tests, because a test list can't name a title holding "›". Retitle them: ${ambiguous.join("; ")}`
    );
  }
  const ids = tests.map((t) => t.id);

  const timings = JSON.parse(readFileSync(TIMINGS, "utf8"));
  const shard = partition(ids, timings, total)[index - 1];
  console.error(
    `Shard ${index}/${total}: ${shard.ids.length} tests, about ${Math.round(shard.seconds)}s of test time.`
  );
  process.stdout.write(shard.ids.map((id) => `[${PROJECT}]${SEPARATOR}${id}`).join("\n") + "\n");
}

function record(path) {
  if (!path)
    throw new Error(
      "Name a merged Playwright JSON report, like the e2e-results artifact's results.json."
    );

  const tests = reportTests(JSON.parse(readFileSync(path, "utf8"))).filter(
    (t) => t.project === PROJECT
  );
  const timings = Object.fromEntries(
    tests.sort((a, b) => (a.id < b.id ? -1 : 1)).map((t) => [t.id, Math.round(t.seconds * 10) / 10])
  );
  writeFileSync(TIMINGS, JSON.stringify(timings, null, 2) + "\n");
  console.log(`Recorded ${tests.length} tests' times in ${TIMINGS}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [command, arg] = process.argv.slice(2);
  try {
    if (command === "list") listShard(arg);
    else if (command === "lanes")
      console.log(JSON.stringify(lanes({ hardTimes: arg === "--hard-times" })));
    else if (command === "record") record(arg);
    else
      throw new Error(
        "usage: node scripts/e2e-shard.mjs list <n>/<total> | lanes [--hard-times] | record <results.json>"
      );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
