import assert from "node:assert/strict";
import { test } from "node:test";

import { staleRecordingsProblem } from "./check-sync-recordings.mjs";

const shipped = { tag: "v0.5.1", date: "2026-11-26" };

test("provider recordings made since the last release pass", () => {
  const recordings = [
    { name: "icloud", recorded: "2026-11-26" },
    { name: "fastmail-wrong-password", recorded: "2026-12-01" },
  ];

  assert.equal(staleRecordingsProblem(recordings, shipped), null);
});

test("a provider recording older than the last release refuses it and names the recording", () => {
  const recordings = [
    { name: "google", recorded: "2026-10-08" },
    { name: "icloud", recorded: "2026-12-01" },
  ];

  const problem = staleRecordingsProblem(recordings, shipped);

  assert.match(problem, /1 provider recording\(s\) predate v0\.5\.1/);
  assert.match(problem, /google\.json, recorded 2026-10-08/);
  assert.doesNotMatch(problem, /icloud/);
  assert.match(problem, /scripts\/record-sync\.sh/);
});

test("a local server's or a made-up recording never holds the release", () => {
  const recordings = [
    { name: "radicale", recorded: "2026-10-04" },
    { name: "made-up-old-events", recorded: "2026-01-01" },
  ];

  assert.equal(staleRecordingsProblem(recordings, shipped), null);
});
