#!/usr/bin/env node
// Turns a Pikos log into a table of how long each thing took.
//
//   pnpm log:timings ~/Library/Logs/app.pikos.desktop/pikos*.log
//   pbpaste | pnpm log:timings -       a sync report copied from the iPhone or the Mac
//
// Pikos on the Mac writes its waits every five minutes and as its window hides or closes, the
// iPhone as the app is left or a sync report is made, so the latest few may not be in the file yet.

import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Every line that carries a time, and what each number in it is a time of. */
const LINES = [
  { names: ([, action]) => [action], pattern: /\btook ([A-Za-z][A-Za-z ]*?) (\d+(?: \d+)*) ms$/ },
  {
    names: () => ["calendar sync: fetch", "calendar sync: missing series", "calendar sync: write"],
    pattern: /\bcalendar_sync_poll .*\bfetch_ms=(\d+) series_ms=(\d+) write_ms=(\d+)/,
  },
  { names: () => ["iCloud: send"], pattern: /\bsent \d+ records (\d+) ms after asked/ },
  {
    names: () => ["iCloud: wait to fetch", "iCloud: fetch"],
    pattern: /\bfetch started (\d+) ms after asked, done (\d+) ms later/,
  },
  { names: () => ["iCloud: write"], pattern: /\bwritten in (\d+) ms/ },
  { names: () => ["reload after an outside change"], pattern: /\breloaded in (\d+) ms/ },
];

/** Every time in the log by what it's a time of, in the order first seen. */
export function timingsIn(log) {
  const timings = new Map();
  const add = (name, ms) => timings.set(name, [...(timings.get(name) ?? []), ms]);

  for (const line of log.split(/\r?\n/)) {
    for (const { names, pattern } of LINES) {
      const match = pattern.exec(line);
      if (!match) continue;

      const named = names(match);
      const isGathered = named[0] === match[1];
      if (isGathered) match[2].split(" ").forEach((ms) => add(named[0], Number(ms)));
      else named.forEach((name, i) => add(name, Number(match[i + 1])));
    }
  }

  return timings;
}

const at = (sorted, share) => sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)];

export function timingsTable(timings) {
  if (timings.size === 0) return "No timings in this log.";

  const rows = [...timings].map(([name, ms]) => {
    const sorted = ms.toSorted((a, b) => a - b);
    return [name, sorted.length, at(sorted, 0.5), at(sorted, 0.95), sorted.at(-1)].map(String);
  });
  const table = [["", "times", "median ms", "95% under", "slowest"], ...rows];
  const widths = table[0].map((_, i) => Math.max(...table.map((row) => row[i].length)));

  return table
    .map((row) =>
      row.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join("  ")
    )
    .join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const paths = process.argv.slice(2);
  if (paths.length === 0) {
    console.error("usage: pnpm log:timings <log file>...   or - to read what's piped in");
    process.exit(2);
  }

  const log = paths.map((path) => readFileSync(path === "-" ? 0 : path, "utf8")).join("\n");
  console.log(timingsTable(timingsIn(log)));
}
