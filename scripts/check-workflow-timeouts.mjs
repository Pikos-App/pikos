#!/usr/bin/env node
// Fails when a workflow job that runs on a runner has no timeout-minutes. GitHub's default is six
// hours, so a hung step holds a runner, and the run's result, for that long.
//
//   node scripts/check-workflow-timeouts.mjs [workflow files...]
//
// With no files it reads every file in .github/workflows. A job that calls a reusable workflow
// (`uses:`) takes no timeout of its own: the called workflow's jobs carry theirs.

import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The names of the jobs in one workflow's text that have runs-on and no timeout-minutes. */
export function jobsWithoutTimeout(text) {
  const missing = [];
  let inJobs = false;
  let job = null;
  let runsOn = false;
  let timeout = false;
  const close = () => {
    if (job && runsOn && !timeout) missing.push(job);
  };
  for (const line of text.split("\n")) {
    if (/^\S/.test(line)) {
      close();
      job = null;
      inJobs = /^jobs:\s*$/.test(line);
      continue;
    }
    if (!inJobs) continue;
    const key = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (key) {
      close();
      job = key[1];
      runsOn = false;
      timeout = false;
      continue;
    }
    if (/^ {4}runs-on:/.test(line)) runsOn = true;
    if (/^ {4}timeout-minutes:/.test(line)) timeout = true;
  }
  close();
  return missing;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const dir = ".github/workflows";
  const files =
    process.argv.length > 2
      ? process.argv.slice(2)
      : readdirSync(dir)
          .filter((f) => /\.ya?ml$/.test(f))
          .map((f) => join(dir, f));
  const found = files.flatMap((file) =>
    jobsWithoutTimeout(readFileSync(file, "utf8")).map((job) => `${file}: job "${job}"`)
  );
  if (found.length) {
    console.error("These jobs have no timeout-minutes, so a hang holds the runner for six hours:");
    for (const line of found) console.error(`  ${line}`);
    console.error("Give each one a timeout-minutes a little over its slowest cold run.");
    process.exit(1);
  }
  console.log(`Every job in ${files.length} workflow files has a timeout.`);
}
