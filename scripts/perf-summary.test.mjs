import assert from "node:assert/strict";
import { test } from "node:test";

import { perfRecords, perfTable } from "./perf-summary.mjs";

const output = `Running 2 tests using 1 worker
[perf-prod] › e2e/perf.prod.spec.ts:14:1 › app boots to interactive under 500ms @perf-prod
[perf] {"metric":"p1.boot_to_ready","passed":true,"threshold":500,"unit":"ms","value":212.34,"ts":1}
[perf] {"count":2,"longest":81,"metric":"p3.editor_typing","passed":false,"tbt":31,"threshold":0,"unit":"ms","ts":2}
[perf] {"metric":"cut
  2 passed (4.1s)`;

test("reads each whole record and skips a line cut short", () => {
  assert.deepEqual(
    perfRecords(output).map((r) => r.metric),
    ["p1.boot_to_ready", "p3.editor_typing"]
  );
});

test("a timing row shows its value and bar, a blocking row its blocking time", () => {
  const table = perfTable(perfRecords(output));
  assert.match(table, /\| p1\.boot_to_ready \| 212\.3 ms \| < 500 ms \| within \|/);
  assert.match(
    table,
    /\| p3\.editor_typing \| blocking 31 ms, longest 81 ms, 2 long \| blocking ≤ 0 ms \| \*\*over\*\* \|/
  );
});

test("output with no records says so", () => {
  assert.equal(perfTable([]), "No perf results were printed.");
});
