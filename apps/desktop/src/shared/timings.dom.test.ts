import { afterEach, beforeEach, expect, it, vi } from "vitest";

const lines = vi.hoisted(() => [] as string[]);
vi.mock("@/shared/logger", () => ({
  createLogger: () => ({
    info: (line: string) => lines.push(line),
    warn: (line: string) => lines.push(line),
  }),
}));

let timings: typeof import("./timings");

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  timings = await import("./timings");
  lines.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function wait(action: import("./timings").TimedAction, ms: number) {
  const since = performance.now();
  vi.advanceTimersByTime(ms);
  timings.recordWait(action, since);
}

it("gathers the waits into one line per action, written after a while", () => {
  wait("open page", 41);
  wait("save page", 12);
  wait("open page", 38);
  expect(lines).toEqual([]);

  vi.advanceTimersByTime(timings.TIMINGS_WRITTEN_EVERY_MS);
  expect(lines).toEqual(["took open page 41 38 ms", "took save page 12 ms"]);
});

it("writes an action's first slow wait as it happens", () => {
  wait("search", 100);
  wait("search", 140);
  wait("search", 150);
  expect(lines).toEqual(["slow: search 140 ms"]);
});

it("times a wait from where it started to the paint after it ended, once", () => {
  timings.waitStarted("switch view");
  vi.advanceTimersByTime(30);
  timings.waitEnded("switch view");
  timings.waitEnded("switch view");
  vi.advanceTimersByTime(50);
  timings.writeTimings();
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/^took switch view \d+ ms$/);
});

it("writes what it has as the window hides, and drops a wait the window was hidden for", () => {
  timings.writeTimingsWhenHidden();
  wait("search", 20);
  const since = performance.now();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(lines).toEqual(["took search 20 ms"]);

  hidden.mockReturnValue(false);
  vi.advanceTimersByTime(60_000);
  timings.recordWait("search", since);
  timings.writeTimings();
  expect(lines).toHaveLength(1);
});
