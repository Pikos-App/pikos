/** The local moment a run starts at, whatever day it is: a midweek, midmonth morning, clear of every
 *  edge a date test could trip on. The scheduled run sets the edges themselves
 *  (`HARD_TIMES` in scripts/e2e-shard.mjs). */
const STARTS_AT = process.env["PIKOS_E2E_NOW"] || "2026-09-16T10:05:00";

/** The writer reads the same name (`crates/pikos-db/src/fresh.rs`). */
const SHIFT = "PIKOS_CLOCK_SHIFT_MS";

/** Fixes how far the run's clock sits from the real one. A config calls it once its zone is set, and
 *  the environment carries it to the workers, the writer and the CLI, so all of them agree. */
export function shiftClock(): void {
  const startsAt = new Date(STARTS_AT).getTime();
  if (Number.isNaN(startsAt)) throw new Error(`PIKOS_E2E_NOW isn't a date and time: ${STARTS_AT}`);

  process.env[SHIFT] ??= String(startsAt - Date.now());
}

/** Marks each test of a run at a time of its own with that time, so a report that merges several can
 *  tell them apart. */
export function clockTag(): { tag?: string } {
  return process.env["PIKOS_E2E_NOW"] ? { tag: `@at-${STARTS_AT}` } : {};
}

function shiftMs(): number {
  return Number(process.env[SHIFT] ?? 0);
}

/** Now, as the app under test reads it. For a spec that needs the date outside the browser. */
export function testNow(): Date {
  return new Date(Date.now() + shiftMs());
}

/** Moves the page's `Date` by the run's shift and leaves its timers real. `page.clock` would fake
 *  those too, which the animation and drag tests can't run under. */
export function shiftedDateScript(): string {
  return `(() => {
    const RealDate = Date;
    const now = () => RealDate.now() + ${shiftMs()};
    const ShiftedDate = new Proxy(RealDate, {
      apply: () => new RealDate(now()).toString(),
      construct: (target, args, newTarget) =>
        Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget),
      get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
    });
    RealDate.prototype.constructor = ShiftedDate;
    globalThis.Date = ShiftedDate;
  })();`;
}
