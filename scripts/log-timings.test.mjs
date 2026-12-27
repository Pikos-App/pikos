import assert from "node:assert/strict";
import { test } from "node:test";

import { timingsIn, timingsTable } from "./log-timings.mjs";

const log = `[2026-12-26][09:00:00][webview][WARN] [Timing] slow: open page 210 ms
[2026-12-26][09:05:00][webview][INFO] [Timing] took open page 41 38 210 ms
[2026-12-26][09:10:00][webview][INFO] [Timing] took open page 40 ms
[2026-12-26][09:10:01][pikos_calendar_sync::engine][INFO] calendar_sync_poll calendar=c1 kind=full events=3 removals=0 applied=3 fetch_ms=812 series_ms=0 write_ms=14
09:10:02 took open Pikos 620 ms
09:10:03 sent 3 records 340 ms after asked
09:10:04 fetch started 2 ms after asked, done 450 ms later
09:10:05 written in 17 ms
[2026-12-26][09:10:06][webview][INFO] [sync] reloaded in 33 ms`;

test("every wait is counted once, and a slow line repeats one already gathered", () => {
  assert.deepEqual(Object.fromEntries(timingsIn(log)), {
    "calendar sync: fetch": [812],
    "calendar sync: missing series": [0],
    "calendar sync: write": [14],
    "iCloud: fetch": [450],
    "iCloud: send": [340],
    "iCloud: wait to fetch": [2],
    "iCloud: write": [17],
    "open page": [41, 38, 210, 40],
    "open Pikos": [620],
    "reload after an outside change": [33],
  });
});

test("the table gives the median, the 95th percentile and the slowest", () => {
  const [, row] = timingsTable(new Map([["search", [30, 10, 20, 400]]])).split("\n");
  assert.deepEqual(row.trim().split(/\s+/), ["search", "4", "20", "400", "400"]);
});

test("a log with no timings says so", () => {
  assert.equal(timingsTable(timingsIn("app started")), "No timings in this log.");
});
