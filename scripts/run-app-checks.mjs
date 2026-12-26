#!/usr/bin/env node
// Runs the QA rows' checks on the real app, and keeps each pass for the release to read, which
// runs none of them itself (PKOS-0268).
//
//   pnpm qa:app                      the checks the next release still needs
//   pnpm qa:app --list               says which those are and why, and runs nothing
//   pnpm qa:app --check              the release gate: fails while any is still needed
//   pnpm qa:app WIN-11 CAL-28        the checks that take these rows, needed or not
//   pnpm qa:app --all                every check, as a major release needs
//   pnpm qa:app --since <rev>        needed since another commit than the last release
//
// A check is needed when a change since the last release reaches a row it takes, and stays needed
// until it passes with nothing reaching those rows afterwards. A row is reached as it is for the
// release's QA copy: by its paths, its script or a library it serves (lib/qa-rows.mjs). A check
// covers every row on its `// qa:` line, so one reached row runs the whole script. Changes are read
// from commits, so a pass on uncommitted work isn't kept, and says so.
//
// Every check runs even when an earlier one fails. What happens goes to stderr, and stdout gets the
// one line the release record keeps. Exit 0 when every check that ran passed.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { SCREEN_PATHS } from "./check-screen-review.mjs";
import {
  automatedRows,
  git,
  importGraph,
  isInHistory,
  isTouched,
  readMaster,
  ROOT,
  touches,
} from "./lib/qa-rows.mjs";

/** Script → the commit it last passed on, and the day. */
const PASSES = join(ROOT, ".agent/qa/app-checks.json");

/** What a network call can arrive in: the app's code, and the libraries it's built with. Beside
 *  them, what the check itself is made of. */
const NETWORK_PATHS = [
  ...SCREEN_PATHS.desktop,
  "Cargo.lock",
  "pnpm-lock.yaml",
  "scripts/check-egress.mjs",
  "scripts/egress-hosts.py",
  "apps/marketing/scripts",
];

/** They share one screen, and most share Pikos Verify, so they run one after another. One with
 *  `paths` is reached by any change under them, since no list of rows could name them all. */
const CHECKS = [
  { paths: NETWORK_PATHS, script: "scripts/check-egress.mjs" },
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

/** Each check as the release sees it: "unneeded" when no change reaches it, "passed" when nothing
 *  has reached it since its last pass, and "needed" otherwise. `reachedSince(check, commit)` gives
 *  the rows a change since `commit` reaches; with no `base`, every row counts as reached. */
export function standing(checks, passes, base, reachedSince) {
  return checks.map((check) => {
    const because = base === null ? check.rows : reachedSince(check, base);
    if (because.length === 0) return { ...check, because, state: "unneeded" };

    const pass = passes[check.script];
    const isCovered = pass !== undefined && reachedSince(check, pass.commit).length === 0;
    return { ...check, because, pass, state: isCovered ? "passed" : "needed" };
  });
}

export function parseArgs(argv) {
  const opts = { all: false, check: false, list: false, rows: [], since: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--all") opts.all = true;
    else if (arg === "--check") opts.check = true;
    else if (arg === "--list") opts.list = true;
    else if (arg === "--since" && argv[i + 1]) opts.since = argv[++i];
    else if (/^[A-Z][A-Z0-9]*-\d+$/.test(arg)) opts.rows.push(arg);
    else throw new Error(`unknown argument: ${arg}`);
  }

  return opts;
}

/** `reachedSince` for this checkout. Each commit's changes are worked out once, and the import graph
 *  they're followed through, which takes seconds, once for all of them. */
function reachReader() {
  const { sections } = readMaster();
  const rowsByCommit = new Map();
  let shared = null;

  const changedRows = (commit) => {
    shared ??= { automated: automatedRows(), graph: importGraph() };
    const { reasons } = touches({ ...shared, range: `${commit}..HEAD`, sections });
    return new Set(
      sections.flatMap((s) => s.rows.filter((row) => isTouched(reasons, s, row)).map((r) => r.id))
    );
  };

  return (check, commit) => {
    if (check.paths) {
      const changed = git("diff", "--name-only", `${commit}..HEAD`, "--", ...check.paths);
      return changed ? check.rows : [];
    }
    if (!rowsByCommit.has(commit)) rowsByCommit.set(commit, changedRows(commit));
    return check.rows.filter((row) => rowsByCommit.get(commit).has(row));
  };
}

const readPasses = () => (existsSync(PASSES) ? JSON.parse(readFileSync(PASSES, "utf8")) : {});

/** Keeps a pass, and drops the one before when the check has failed since. */
function savePass(script, pass) {
  const passes = readPasses();
  if (pass) passes[script] = pass;
  else delete passes[script];
  writeFileSync(PASSES, `${JSON.stringify(passes, null, 2)}\n`);
}

const say = (line) => console.error(line);

const short = (commit) => commit.slice(0, 9);

const describe = {
  needed: ({ because, script }) => `run     ${script} for ${because.join(", ")}`,
  passed: ({ pass, script }) => `passed  ${script} at ${short(pass.commit)} on ${pass.date}`,
  unneeded: ({ script }) => `skip    ${script}`,
};

/** Runs the checks in turn and keeps what each came to; returns the scripts that failed. */
function run(checks) {
  const commit = git("rev-parse", "HEAD");
  const isStillCommitted = () =>
    git("rev-parse", "HEAD") === commit && git("status", "--porcelain") === "";

  const failed = [];
  for (const { args = [], script } of checks) {
    say(`\n── ${script}`);
    const wasCommitted = isStillCommitted();
    const { status } = spawnSync(process.execPath, [join(ROOT, script), ...args], {
      stdio: ["ignore", 2, 2],
    });

    if (status !== 0) {
      failed.push(script);
      savePass(script, null);
    } else if (wasCommitted && isStillCommitted()) {
      savePass(script, { commit, date: new Date().toLocaleDateString("en-CA") });
    } else {
      say("Passed, but not kept for the release: the tree has uncommitted changes, or moved.");
    }
  }

  return failed;
}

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

  const lastRelease = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*");
  const since = opts.since ?? lastRelease;
  let chosen;
  let scope = `what changed since ${since}`;
  if (opts.rows.length > 0) {
    scope = opts.rows.join(", ");
    chosen = choose(checks, new Set(opts.rows)).map((check) => ({
      ...check,
      state: check.because.length > 0 ? "needed" : "unneeded",
    }));
  } else {
    if (opts.all) scope = "every row";
    // A pass on another branch says nothing about this one, and a major release takes nothing on
    // trust from before the last release.
    const counts = ({ commit }) =>
      isInHistory(commit, "HEAD") && (!opts.all || isInHistory(lastRelease, commit));
    const passes = Object.fromEntries(
      Object.entries(readPasses()).filter(([, pass]) => counts(pass))
    );
    chosen = standing(checks, passes, opts.all ? null : since, reachReader());
  }

  for (const check of chosen) say(describe[check.state](check));
  if (opts.list) return 0;

  const needed = chosen.filter((check) => check.state === "needed");
  if (opts.check && needed.length > 0) {
    const command = opts.all ? "pnpm qa:app --all" : "pnpm qa:app";
    say(
      `\n${needed.length} check(s) on the real app haven't passed on this code. Run \`${command}\`.`
    );
    return 1;
  }

  const failed = run(needed);
  if (failed.length > 0) {
    say(`\nFailed: ${failed.join(", ")}`);
    return 1;
  }

  const passed = chosen.filter((check) => check.state !== "unneeded");
  const rows = passed.flatMap((check) => check.because);
  const rowList = rows.length > 0 ? ` (${rows.join(", ")})` : "";
  console.log(
    `Real-app checks for ${scope}: ${passed.length} passed${rowList}, ${chosen.length - passed.length} had nothing to check.`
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
