#!/usr/bin/env node
// Runs the QA rows' checks on the real app, only those whose rows a change reaches (PKOS-0264).
//
//   pnpm qa:app                      the checks for what changed since the last release
//   pnpm qa:app --list               says which would run and why, and runs nothing
//   pnpm qa:app WIN-11 CAL-28        the checks that take these rows, changed or not
//   pnpm qa:app --all                every check, as a major release does
//   pnpm qa:app --since <rev>        measured from another commit
//
// A row is reached as it is for the release's QA copy: by its paths, its script or a library it
// serves (lib/qa-rows.mjs). A check covers every row on its `// qa:` line, so one reached row runs
// the whole script. Changes are read from commits, so uncommitted work isn't counted, and says so.
//
// Every check runs even when an earlier one fails. What happens goes to stderr, and stdout gets the
// one line the release record keeps. Exit 0 when every check that ran passed.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  automatedRows,
  git,
  importGraph,
  isTouched,
  readMaster,
  ROOT,
  touches,
} from "./lib/qa-rows.mjs";

/** They share one screen, and most share Pikos Verify, so they run one after another. */
const CHECKS = [
  { script: "scripts/check-frames.mjs" },
  {
    args: ["staging", join(homedir(), "Applications/Pikos Staging.app")],
    script: "scripts/check-app-identity.mjs",
  },
  { script: "scripts/verify-restart-rows.mjs" },
  { script: "scripts/verify-window-rows.mjs" },
  { script: "scripts/verify-relaunch-rows.mjs" },
  { script: "scripts/verify-outside-write-rows.mjs" },
  { script: "scripts/verify-menu-rows.mjs" },
  { script: "scripts/verify-title-bar-rows.mjs" },
  { script: "scripts/verify-update-rows.mjs" },
  { script: "scripts/verify-egress-sync.mjs" },
];

/** The rows a script's `// qa:` line claims. */
export function rowsClaimed(text) {
  const claim = /^\/\/ qa: (.+)$/m.exec(text)?.[1] ?? "";
  return claim.split(/,\s*/).map((tag) => tag.split(":")[0]);
}

/** Each check with the rows that call for it: those `wanted` names, or every row it has when
 *  `wanted` is null. */
export function choose(checks, wanted) {
  return checks.map((check) => ({
    ...check,
    because: check.rows.filter((row) => wanted === null || wanted.has(row)),
  }));
}

export function parseArgs(argv) {
  const opts = { all: false, list: false, rows: [], since: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--all") opts.all = true;
    else if (arg === "--list") opts.list = true;
    else if (arg === "--since" && argv[i + 1]) opts.since = argv[++i];
    else if (/^[A-Z][A-Z0-9]*-\d+$/.test(arg)) opts.rows.push(arg);
    else throw new Error(`unknown argument: ${arg}`);
  }

  return opts;
}

function changedRows(since) {
  const { sections } = readMaster();
  const { reasons } = touches({
    automated: automatedRows(),
    graph: importGraph(),
    range: `${since}..HEAD`,
    sections,
  });
  return new Set(
    sections.flatMap((s) => s.rows.filter((row) => isTouched(reasons, s, row)).map((r) => r.id))
  );
}

const say = (line) => console.error(line);

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const checks = CHECKS.map((check) => ({
    ...check,
    rows: rowsClaimed(readFileSync(join(ROOT, check.script), "utf8")),
  }));
  const unknown = opts.rows.filter((row) => !checks.some((check) => check.rows.includes(row)));
  if (unknown.length > 0) {
    throw new Error(`no check on the real app takes ${unknown.join(", ")}; see pnpm qa:marks`);
  }

  let wanted = null;
  let scope = "every row";
  if (opts.rows.length > 0) {
    wanted = new Set(opts.rows);
    scope = opts.rows.join(", ");
  } else if (!opts.all) {
    const since = opts.since ?? git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*");
    wanted = changedRows(since);
    scope = `what changed since ${since}`;
    if (git("status", "--porcelain")) say("Uncommitted changes aren't counted.");
  }

  const chosen = choose(checks, wanted);
  for (const { because, script } of chosen) {
    say(because.length > 0 ? `run   ${script} for ${because.join(", ")}` : `skip  ${script}`);
  }
  if (opts.list) return 0;

  const failed = [];
  const toRun = chosen.filter((check) => check.because.length > 0);
  for (const { args = [], script } of toRun) {
    say(`\n── ${script}`);
    const run = spawnSync(process.execPath, [join(ROOT, script), ...args], {
      stdio: ["ignore", 2, 2],
    });
    if (run.status !== 0) failed.push(script);
  }

  if (failed.length > 0) {
    say(`\nFailed: ${failed.join(", ")}`);
    return 1;
  }
  const rows = toRun.flatMap((check) => check.because);
  const skipped = chosen.length - toRun.length;
  console.log(
    `Real-app checks for ${scope}: ${toRun.length} passed${rows.length > 0 ? ` (${rows.join(", ")})` : ""}, ${skipped} had nothing to check.`
  );
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`run-app-checks: ${error.message}`);
    process.exitCode = 1;
  }
}
