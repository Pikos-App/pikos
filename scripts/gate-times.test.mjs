import assert from "node:assert/strict";
import { test } from "node:test";

import { gateTimes } from "./gate-times.mjs";

const run = (gate, ms, exit, steps) => ({ at: 1, exit, gate, ms, steps });

test("each gate's runs, failures and times, its steps slowest first", () => {
  const [prePush] = gateTimes([
    run("pre-push", 600_000, 0, [
      { exit: 0, ms: 120_000, step: "unit suite", waited_ms: 0 },
      { exit: 0, ms: 480_000, step: "rust gate", waited_ms: 60_000 },
    ]),
    run("pre-push", 1_200_000, 1, [
      { exit: 0, ms: 150_000, step: "unit suite", waited_ms: 0 },
      { exit: 1, ms: 1_050_000, step: "rust gate", waited_ms: 300_000 },
    ]),
  ]);

  assert.equal(prePush.gate, "pre-push");
  assert.equal(prePush.runs, 2);
  assert.equal(prePush.failed, 1);
  assert.equal(prePush.maxMs, 1_200_000);
  assert.deepEqual(
    prePush.steps.map((s) => s.step),
    ["rust gate", "unit suite"]
  );
  assert.equal(prePush.steps[0].maxMs, 1_050_000);
  assert.equal(prePush.steps[0].p50WaitedMs, 300_000);
});

test("gates are kept apart", () => {
  const gates = gateTimes([run("verify", 30_000, 0, []), run("full-gate", 3_600_000, 0, [])]);
  assert.deepEqual(
    gates.map((g) => g.gate),
    ["verify", "full-gate"]
  );
});
