#!/usr/bin/env node
// Fails a CI run that printed a warning not on the allowed list, so the run's warnings stay at
// zero and a new one is read when it appears rather than scrolled past for months.
//
//   node scripts/ci-warnings.mjs              reads this run's finished jobs from GitHub
//   node scripts/ci-warnings.mjs <log...>     reads saved job logs, for trying it locally
//
// The allowed list is .github/ci-warnings-allowed.json: a pattern and why it can't be fixed here.

import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** What counts as a warning: the compiler's and cargo's, Actions' own annotations, Node's
 *  deprecations, cargo audit's advisories and xcodebuild's. */
const WARNING_LINES = [
  /^warning: /,
  /##\[warning\]/,
  /\bDeprecationWarning\b/,
  /^\s*Warning: /,
  /\bWARNING: /,
];

const clean = (line) =>
  line
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z /, "")
    .trimEnd();

/** The distinct warning lines in one job's log that no allowed pattern covers, in log order. */
export function newWarnings(log, allowed) {
  const patterns = allowed.map((a) => new RegExp(a.pattern));
  const found = new Set();
  for (const raw of log.split("\n")) {
    const line = clean(raw);
    const isWarning = WARNING_LINES.some((re) => re.test(line));
    if (isWarning && !patterns.some((re) => re.test(line))) found.add(line.trim());
  }
  return [...found];
}

async function github(path) {
  const res = await fetch(`${process.env.GITHUB_API_URL}${path}`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${process.env.GH_TOKEN}`,
    },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
  return res;
}

/** The jobs whose logs are read: finished, not this one, and given a runner. A job no runner
 *  took has no log, and asking for it gets a 404: a skipped one, like the Mac bundle on a pull
 *  request, and one cancelled while still queued. */
export function jobsToRead(jobs, self) {
  return jobs.filter((j) => j.status === "completed" && j.runner_name && j.name !== self);
}

/** Each finished job of this run, other than this one, with its log. */
async function runLogs() {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run, THIS_JOB: self } = process.env;
  const jobs = [];
  for (let page = 1; ; page++) {
    const batch = (
      await (
        await github(`/repos/${repo}/actions/runs/${run}/jobs?per_page=100&page=${page}`)
      ).json()
    ).jobs;
    jobs.push(...batch);
    if (batch.length < 100) break;
  }
  return Promise.all(
    jobsToRead(jobs, self).map(async (j) => ({
      name: j.name,
      log: await (await github(`/repos/${repo}/actions/jobs/${j.id}/logs`)).text(),
    }))
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const allowed = JSON.parse(
    readFileSync(new URL("../.github/ci-warnings-allowed.json", import.meta.url), "utf8")
  );
  const files = process.argv.slice(2);
  const logs = files.length
    ? files.map((f) => ({ name: f, log: readFileSync(f, "utf8") }))
    : await runLogs();
  let count = 0;
  for (const { name, log } of logs) {
    for (const line of newWarnings(log, allowed)) {
      count++;
      console.log(`::error title=New warning in ${name}::${line}`);
    }
  }
  if (count) {
    console.log(
      `${count} warning${count === 1 ? "" : "s"} the run didn't print before. Fix each, or add its pattern and the reason it can't be fixed to .github/ci-warnings-allowed.json.`
    );
    process.exit(1);
  }
  console.log(`No new warnings across ${logs.length} jobs.`);
}
