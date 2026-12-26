import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { HARD_TIMES, lanes, partition, reportTests, unnameable } from "./e2e-shard.mjs";

const timings = JSON.parse(
  readFileSync(new URL("../apps/desktop/e2e/shard-timings.json", import.meta.url), "utf8")
);

test("every test lands in exactly one shard, new ones included", () => {
  const ids = [...Object.keys(timings), "new.spec.ts › a test with no timing yet"];
  const shards = partition(ids, timings, 8);
  const dealt = shards.flatMap((s) => s.ids);

  assert.equal(dealt.length, ids.length);
  assert.deepEqual(new Set(dealt), new Set(ids));
});

test("the shards' times come out within a slow test of each other", () => {
  const shards = partition(Object.keys(timings), timings, 8).map((s) => s.seconds);
  const slowest = Math.max(...Object.values(timings));

  assert.ok(Math.max(...shards) - Math.min(...shards) <= slowest, shards.join(", "));
});

test("the split doesn't depend on the order tests are listed in", () => {
  const ids = Object.keys(timings);
  const forward = partition(ids, timings, 8).map((s) => s.ids.sort());
  const backward = partition([...ids].reverse(), timings, 8).map((s) => s.ids.sort());

  assert.deepEqual(forward, backward);
});

test("a report's tests are named by file and title path, with every attempt's time", () => {
  const report = {
    suites: [
      {
        file: "a.spec.ts",
        specs: [
          { title: "top", tests: [{ projectName: "bridge", results: [{ duration: 1500 }] }] },
        ],
        suites: [
          {
            file: "a.spec.ts",
            title: "dark",
            specs: [
              {
                title: "inner",
                tests: [
                  { projectName: "bridge", results: [{ duration: 1000 }, { duration: 2000 }] },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  assert.deepEqual(
    reportTests(report).map(({ id, seconds }) => ({ id, seconds })),
    [
      { id: "a.spec.ts › top", seconds: 1.5 },
      { id: "a.spec.ts › dark › inner", seconds: 3 },
    ]
  );
});

test("a title holding › is caught, since a test list would silently skip it", () => {
  const report = {
    suites: [
      {
        file: "a.spec.ts",
        specs: [
          {
            title: "Page › Move to Folder… files it",
            tests: [{ projectName: "bridge", results: [] }],
          },
          { title: "plain", tests: [{ projectName: "bridge", results: [] }] },
        ],
      },
    ],
  };

  assert.deepEqual(unnameable(reportTests(report)), [
    "a.spec.ts › Page › Move to Folder… files it",
  ]);
});

test("an everyday run has every shard once and the large workspace, all at the usual time", () => {
  const everyday = lanes({ hardTimes: false });

  assert.deepEqual(
    everyday.map(({ shard }) => shard),
    ["1/8", "2/8", "3/8", "4/8", "5/8", "6/8", "7/8", "8/8", ""]
  );
  assert.ok(everyday.every(({ now }) => now === ""));
});

test("a scheduled run adds the whole suite at each hard time", () => {
  const added = lanes({ hardTimes: true }).slice(lanes({ hardTimes: false }).length);

  for (const { now } of HARD_TIMES) {
    const shards = added.filter((lane) => lane.now === now).map(({ shard }) => shard);
    assert.deepEqual(shards, ["1/4", "2/4", "3/4", "4/4"]);
  }
  assert.equal(added.length, HARD_TIMES.length * 4);
});

test("the hard times are the ones they're named for", () => {
  const [saturday, newYearsEve, early] = HARD_TIMES.map(({ now }) => new Date(now));

  assert.equal(saturday.getDay(), 6);
  assert.deepEqual(
    [newYearsEve.getMonth(), newYearsEve.getDate(), newYearsEve.getHours()],
    [11, 31, 23]
  );
  assert.equal(early.getHours(), 1);
});
