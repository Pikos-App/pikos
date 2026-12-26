#!/usr/bin/env node
// Holds a release until an agent has read its whole diff and every finding has an answer.
//
//   node scripts/check-diff-review.mjs --since v0.6.0               prints the record line, or fails
//   node scripts/check-diff-review.mjs --since v0.6.0 --next-base   where the next read starts
//
// `pnpm qa:diff` does the reading and keeps it in a private file beside the QA master, one section
// for each range it read. A read after some fixes starts at the last commit read, so only the
// fixes are read again. A finding is a box, answered by ticking it and writing after an arrow what
// came of it: `- [x] **Title.** → fixed`, a backlog item, or why it isn't a problem.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { SCREEN_PATHS } from "./check-screen-review.mjs";
import { git, isInHistory, ROOT } from "./lib/qa-rows.mjs";

const REVIEW = join(ROOT, ".agent/qa/diff-review.md");

/** The ranges read, in order, and the findings still without an answer. */
export function readReview(text) {
  const reads = [...text.matchAll(/^## `(\S+)\.\.(\S+)` · (\S+)$/gm)].map(([, from, to, date]) => ({
    date,
    from,
    to,
  }));
  const findings = text.split("\n").filter((line) => /^- \[[ x]\] /.test(line));
  const unanswered = findings.filter((line) => !/^- \[x\] .*→ *\S/.test(line));
  return { findings, reads, unanswered };
}

/** Where the next read starts: the last commit read since this release's base, or the base. */
export function nextBase(review, since, isInThisBranch) {
  const last = review.reads.at(-1);
  const isThisRelease = review.reads[0]?.from === since;
  return isThisRelease && isInThisBranch(last.to) ? last.to : since;
}

/** Why the release must wait, or null. `changedSince(commit)` lists the app's files changed since. */
export function reviewProblem(review, since, isInThisBranch, changedSince) {
  const base = nextBase(review, since, isInThisBranch);
  if (base === since) return `nobody has read what changed since ${since}. Run \`pnpm qa:diff\`.`;

  const changed = changedSince(base);
  if (changed.length > 0) {
    return `${changed.length} file(s) of the app changed since it was read at ${base.slice(0, 9)}, for example ${changed[0]}. Run \`pnpm qa:diff\`, which reads only those changes.`;
  }
  if (review.unanswered.length > 0) {
    return `${review.unanswered.length} finding(s) have no answer in .agent/qa/diff-review.md, for example ${review.unanswered[0].slice(6, 126)}. Tick each and write → and what came of it.`;
  }
  return null;
}

function changedSince(commit) {
  return git("diff", "--name-only", commit, "HEAD", "--", ...SCREEN_PATHS.desktop)
    .split("\n")
    .filter(Boolean);
}

function main(argv) {
  const at = argv.indexOf("--since");
  const since = at === -1 ? undefined : argv[at + 1];
  if (!since) throw new Error("usage: check-diff-review.mjs --since <last release> [--next-base]");

  const review = readReview(existsSync(REVIEW) ? readFileSync(REVIEW, "utf8") : "");
  const isInThisBranch = (commit) => isInHistory(commit, "HEAD");
  if (argv.includes("--next-base")) {
    console.log(nextBase(review, since, isInThisBranch));
    return 0;
  }

  const problem = reviewProblem(review, since, isInThisBranch, changedSince);
  if (problem) {
    console.error(
      `✗ Diff review: ${problem} SKIP_DIFF_REVIEW="<why>" releases anyway and records why.`
    );
    return 1;
  }
  const last = review.reads.at(-1);
  console.log(
    `Diff review: everything since ${since} read at ${last.to.slice(0, 9)} on ${last.date}, ${review.findings.length} finding(s) answered.`
  );
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`check-diff-review: ${error.message}`);
    process.exitCode = 1;
  }
}
