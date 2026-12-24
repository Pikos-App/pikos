import assert from "node:assert/strict";
import { test } from "node:test";

import { jobsWithoutTimeout } from "./check-workflow-timeouts.mjs";

const workflow = `name: CI
on:
  push:
    branches: [main]
env:
  NODE_VERSION: 24
jobs:
  timed:
    name: Timed
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - run: echo hi
  untimed:
    runs-on: ubuntu-latest
    steps:
      - name: A step's own timeout doesn't count
        timeout-minutes: 5
        run: echo hi
  reusable:
    uses: ./.github/workflows/_build.yml
  last:
    runs-on: \${{ matrix.platform }}
`;

test("names the jobs on a runner with no job-level timeout, the last job included", () => {
  assert.deepEqual(jobsWithoutTimeout(workflow), ["untimed", "last"]);
});

test("a job calling a reusable workflow needs none", () => {
  assert.ok(!jobsWithoutTimeout(workflow).includes("reusable"));
});

test("keys under on: and env: are not jobs", () => {
  assert.deepEqual(jobsWithoutTimeout("on:\n  push:\n    runs-on: x\n"), []);
});
