// How long the app keeps a person waiting, written to pikos.log. The iPhone writes the same lines
// (PikosSupport's Timings.swift) and `pnpm log:timings` turns either log into a table.
//
// Every wait is held in memory and written together, one line per action, so a day's use adds a few
// lines. Only a slow one is also written as it happens, beside whatever else the log says then.

import { createLogger } from "@/shared/logger";

export type TimedAction =
  | "add with Quick Add"
  | "open page"
  | "open Pikos"
  | "save page"
  | "search"
  | "switch view";

const INSTANT_MS = 100;
/** Launch is counted from the window's start and takes about 600 ms at any workspace size. */
const LAUNCH_MS = 1000;
export const TIMINGS_WRITTEN_EVERY_MS = 5 * 60_000;

const log = createLogger("Timing");

const started = new Map<TimedAction, number>([["open Pikos", 0]]);
const waits = new Map<TimedAction, number[]>();
const saidSlow = new Set<TimedAction>();
let timer: ReturnType<typeof setTimeout> | null = null;
let hiddenAt = Number.NEGATIVE_INFINITY;

/** Notes a wait that began at `since`, on `performance.now()`'s clock, and has just ended. */
export function recordWait(action: TimedAction, since: number): void {
  // A hidden window isn't painted, so what ends there can have waited for the person instead.
  const wasHidden = document.hidden || since <= hiddenAt;
  if (wasHidden) return;

  const ms = Math.round(performance.now() - since);
  waits.set(action, [...(waits.get(action) ?? []), ms]);
  timer ??= setTimeout(writeTimings, TIMINGS_WRITTEN_EVERY_MS);

  const limit = action === "open Pikos" ? LAUNCH_MS : INSTANT_MS;
  const isFirstSlow = ms > limit && !saidSlow.has(action);
  if (!isFirstSlow) return;

  saidSlow.add(action);
  log.warn(`slow: ${action} ${ms} ms`);
}

/** The same, ending when what React just committed is on screen. */
export function recordWaitOncePainted(action: TimedAction, since: number): void {
  requestAnimationFrame(() => setTimeout(() => recordWait(action, since), 0));
}

/** For a wait that ends in another component. A second start replaces the first. */
export function waitStarted(action: TimedAction): void {
  started.set(action, performance.now());
}

/** Does nothing when no such wait was started. */
export function waitEnded(action: TimedAction): void {
  const since = started.get(action);
  if (since === undefined) return;

  started.delete(action);
  recordWaitOncePainted(action, since);
}

export function writeTimings(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  for (const [action, ms] of waits) log.info(`took ${action} ${ms.join(" ")} ms`);
  waits.clear();
  saidSlow.clear();
}

export function writeTimingsWhenHidden(): void {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;

    hiddenAt = performance.now();
    writeTimings();
  });
}
