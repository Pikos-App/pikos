#!/usr/bin/env node
// How long the gates take, from the log scripts/lib/gate-timer.sh writes: per gate, its runs and
// their typical and slowest times, then the same per step with the time spent queued for kit's
// build slot, slowest step first.
//
//   node scripts/gate-times.mjs [--days 14]

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function quantile(xs, q) {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

const seconds = (ms) => {
  const s = ms / 1000;
  return s < 60
    ? `${s.toFixed(1)}s`
    : `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}s`;
};

/** Per gate: its runs and times, and each step's, slowest typical step first. */
export function gateTimes(runs) {
  const gates = new Map();
  for (const run of runs) gates.set(run.gate, [...(gates.get(run.gate) ?? []), run]);

  return [...gates].map(([gate, rs]) => {
    const steps = new Map();
    for (const r of rs) {
      for (const s of r.steps ?? []) steps.set(s.step, [...(steps.get(s.step) ?? []), s]);
    }
    return {
      gate,
      runs: rs.length,
      failed: rs.filter((r) => r.exit !== 0).length,
      p50ms: quantile(
        rs.map((r) => r.ms),
        0.5
      ),
      maxMs: Math.max(...rs.map((r) => r.ms)),
      steps: [...steps]
        .map(([step, ss]) => ({
          step,
          runs: ss.length,
          p50ms: quantile(
            ss.map((s) => s.ms),
            0.5
          ),
          maxMs: Math.max(...ss.map((s) => s.ms)),
          p50WaitedMs: quantile(
            ss.map((s) => s.waited_ms ?? 0),
            0.5
          ),
        }))
        .sort((a, b) => b.p50ms - a.p50ms),
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const at = process.argv.indexOf("--days");
  const days = at === -1 ? 14 : Number(process.argv[at + 1]);
  const gitDir = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    encoding: "utf8",
  }).trim();
  const log = join(gitDir, "gate-times.jsonl");
  if (!existsSync(log)) {
    console.log(
      "No gate has been timed yet: the log starts with the next commit, push or full gate."
    );
    process.exit(0);
  }
  const since = Date.now() / 1000 - days * 86400;
  const runs = readFileSync(log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((r) => r.at >= since);
  console.log(`The gates over the last ${days} days (${log}):`);
  for (const g of gateTimes(runs)) {
    console.log(
      `\n${g.gate}: ${g.runs} runs, ${g.failed} failed, typically ${seconds(g.p50ms)}, slowest ${seconds(g.maxMs)}`
    );
    for (const s of g.steps) {
      const waited = s.p50WaitedMs
        ? `, ${seconds(s.p50WaitedMs)} of it queued for the build slot`
        : "";
      console.log(
        `  ${s.step}: typically ${seconds(s.p50ms)}${waited}, slowest ${seconds(s.maxMs)}`
      );
    }
  }
}
