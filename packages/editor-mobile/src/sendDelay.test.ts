import { expect, it } from "vitest";

import { sendDelayFor } from "./sendDelay";

it("saves an ordinary page a moment after typing pauses, and each second without a pause", () => {
  expect(sendDelayFor(0)).toEqual({ maxWaitMs: 1000, pauseMs: 300 });
  expect(sendDelayFor(500_000)).toEqual({ maxWaitMs: 1000, pauseMs: 300 });
});

it("saves a longer page less often, and never waits past five seconds", () => {
  expect(sendDelayFor(1_500_000)).toEqual({ maxWaitMs: 3000, pauseMs: 900 });
  expect(sendDelayFor(50_000_000)).toEqual({ maxWaitMs: 5000, pauseMs: 1500 });
});
