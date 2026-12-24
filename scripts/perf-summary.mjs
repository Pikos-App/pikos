#!/usr/bin/env node
// Turns the perf tests' `[perf] {...}` lines into a table on the GitHub job summary, so a run's
// numbers can be read without opening its log.
//
//   node scripts/perf-summary.mjs perf-output.txt
//
// Prints the table too. It never fails the run: the perf tests are warn-only in CI.

import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Every perf record in a test run's output, in the order printed. */
export function perfRecords(output) {
  const records = [];
  for (const line of output.split("\n")) {
    const at = line.indexOf("[perf] {");
    if (at === -1) continue;
    try {
      records.push(JSON.parse(line.slice(at + "[perf] ".length)));
    } catch {
      // A line cut short in the log is not a record.
    }
  }
  return records;
}

const ms = (n) => (typeof n === "number" ? `${Math.round(n * 10) / 10} ms` : "");

/** A markdown table of the records, one row each. */
export function perfTable(records) {
  if (!records.length) return "No perf results were printed.";
  const rows = records.map((r) => {
    const measured =
      "tbt" in r ? `blocking ${ms(r.tbt)}, longest ${ms(r.longest)}, ${r.count} long` : ms(r.value);
    const bar = "tbt" in r ? `blocking ≤ ${ms(r.threshold)}` : `< ${ms(r.threshold)}`;
    return `| ${r.metric} | ${measured} | ${bar} | ${r.passed ? "within" : "**over**"} |`;
  });
  return [
    "### Perf (prod build, warn only)",
    "",
    "| Metric | Measured | Bar | |",
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const path = process.argv[2];
  if (!path) {
    console.error("usage: node scripts/perf-summary.mjs <perf-test-output>");
    process.exit(2);
  }
  const table = perfTable(perfRecords(readFileSync(path, "utf8")));
  console.log(table);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, table + "\n");
}
