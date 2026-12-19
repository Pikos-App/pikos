import { describe, expect, it } from "vitest";

import type { PageRecurrenceRule, PageSummary } from "../types";
import {
  moveOverdueToTodayLabel,
  planMoveOverdueToToday,
  planSeriesCatchUp,
} from "./moveOverdueToToday";

function makePage(overrides: Partial<PageSummary> = {}): PageSummary {
  return {
    createdAt: "2026-01-01T00:00:00",
    detachIsReversible: false,
    folderId: null,
    id: overrides.id ?? crypto.randomUUID(),
    isRecurring: false,
    priority: 0,
    scheduleLocked: false,
    sortOrder: 0,
    status: "not_started",
    tags: [],
    title: "Untitled",
    updatedAt: "2026-01-01T00:00:00",
    ...overrides,
  };
}

const TODAY = "2026-03-25";

describe("planMoveOverdueToToday — timed pages", () => {
  it("keeps time of day and duration: last week's 9:00–10:00 becomes today's", () => {
    const page = makePage({
      id: "p",
      scheduledEnd: "2026-03-18T10:00:00",
      scheduledStart: "2026-03-18T09:00:00",
    });
    const { moves } = planMoveOverdueToToday([page], TODAY);
    expect(moves).toEqual([
      {
        end: "2026-03-25T10:00:00",
        isRecurring: false,
        pageId: "p",
        previousEnd: "2026-03-18T10:00:00",
        previousStart: "2026-03-18T09:00:00",
        start: "2026-03-25T09:00:00",
      },
    ]);
  });

  it("leaves end undefined when the page had no end", () => {
    const page = makePage({ id: "p", scheduledStart: "2026-03-20T14:30:00" });
    const [move] = planMoveOverdueToToday([page], TODAY).moves;
    expect(move?.start).toBe("2026-03-25T14:30:00");
    expect(move?.end).toBeUndefined();
    expect(move?.previousEnd).toBeUndefined();
  });

  it("keeps a schedule that runs past midnight the same length", () => {
    const page = makePage({
      scheduledEnd: "2026-03-19T01:00:00",
      scheduledStart: "2026-03-18T23:00:00",
    });
    const [move] = planMoveOverdueToToday([page], TODAY).moves;
    expect(move?.start).toBe("2026-03-25T23:00:00");
    expect(move?.end).toBe("2026-03-26T01:00:00");
  });
});

describe("planMoveOverdueToToday — all-day pages", () => {
  it("all-day stays all-day, landing on today", () => {
    const page = makePage({ id: "p", scheduledStart: "2026-03-22" });
    const [move] = planMoveOverdueToToday([page], TODAY).moves;
    expect(move?.start).toBe("2026-03-25");
    expect(move?.end).toBeUndefined();
  });

  it("a multi-day all-day span keeps its length", () => {
    const page = makePage({ scheduledEnd: "2026-03-23", scheduledStart: "2026-03-22" });
    const [move] = planMoveOverdueToToday([page], TODAY).moves;
    expect(move?.start).toBe("2026-03-25");
    expect(move?.end).toBe("2026-03-26");
  });
});

describe("planMoveOverdueToToday — exclusions", () => {
  it("brings a timed repeating page to today at its own time", () => {
    const plan = planMoveOverdueToToday(
      [makePage({ id: "r", isRecurring: true, scheduledStart: "2026-03-20T09:00:00" })],
      TODAY
    );
    expect(plan.moves).toEqual([
      {
        end: undefined,
        isRecurring: true,
        pageId: "r",
        previousEnd: undefined,
        previousStart: "2026-03-20T09:00:00",
        start: "2026-03-25T09:00:00",
      },
    ]);
    expect(plan.syncedKept).toBe(0);
  });

  it("leaves synced mirrors in place and counts them", () => {
    const plan = planMoveOverdueToToday(
      [
        makePage({
          detachIsReversible: false,
          id: "s",
          scheduledStart: "2026-03-20T09:00:00",
          scheduleLocked: true,
          syncState: "active",
        }),
        makePage({ id: "p", scheduledStart: "2026-03-20T09:00:00" }),
      ],
      TODAY
    );
    expect(plan.moves.map((m) => m.pageId)).toEqual(["p"]);
    expect(plan.syncedKept).toBe(1);
  });

  it("leaves a repeating synced mirror in place, counted as synced", () => {
    const plan = planMoveOverdueToToday(
      [
        makePage({
          detachIsReversible: false,
          isRecurring: true,
          scheduledStart: "2026-03-20T09:00:00",
          scheduleLocked: true,
        }),
      ],
      TODAY
    );
    expect(plan.moves).toHaveLength(0);
    expect(plan.syncedKept).toBe(1);
  });

  it("skips a page already dated today without reporting it as left behind", () => {
    // A 9:00 page read at 14:00 sits in Overdue but has nowhere to go.
    const plan = planMoveOverdueToToday(
      [makePage({ scheduledStart: "2026-03-25T09:00:00" })],
      TODAY
    );
    expect(plan).toEqual({ moves: [], syncedKept: 0 });
  });

  it("skips unscheduled pages", () => {
    const plan = planMoveOverdueToToday([makePage({ scheduledStart: null })], TODAY);
    expect(plan.moves).toHaveLength(0);
  });

  it("never moves a page backwards", () => {
    const plan = planMoveOverdueToToday(
      [makePage({ scheduledStart: "2026-03-30T09:00:00" })],
      TODAY
    );
    expect(plan.moves).toHaveLength(0);
  });
});

function makeRule(overrides: Partial<PageRecurrenceRule> = {}): PageRecurrenceRule {
  return {
    createdAt: "2026-01-01T00:00:00",
    id: "rule",
    pageId: "r",
    rrule: "FREQ=DAILY",
    rruleExdates: [],
    scheduledStart: "2026-03-01",
    timezone: "UTC",
    ...overrides,
  };
}

describe("planSeriesCatchUp", () => {
  it("skips every date a daily series missed, so its page lands on today's own date", () => {
    const head = makePage({ id: "r", isRecurring: true, scheduledStart: "2026-03-21" });
    expect(planSeriesCatchUp(head, makeRule(), TODAY)).toEqual({
      landsOnSeriesDate: true,
      skipDates: ["2026-03-21", "2026-03-22", "2026-03-23", "2026-03-24"],
    });
  });

  it("leaves dates already out of the series out of the skip", () => {
    const head = makePage({
      completedOccurrences: { "2026-03-22": "clone" },
      id: "r",
      isRecurring: true,
      scheduledStart: "2026-03-21",
      skippedOccurrences: ["2026-03-23"],
    });
    expect(
      planSeriesCatchUp(head, makeRule({ rruleExdates: ["2026-03-24"] }), TODAY).skipDates
    ).toEqual(["2026-03-21"]);
  });

  it("lands a timed series on today's date at its own time, which the move keeps", () => {
    const head = makePage({ id: "r", isRecurring: true, scheduledStart: "2026-03-23T09:00:00" });
    const rule = makeRule({ scheduledStart: "2026-03-01T09:00:00" });
    expect(planSeriesCatchUp(head, rule, TODAY)).toEqual({
      landsOnSeriesDate: true,
      skipDates: ["2026-03-23", "2026-03-24"],
    });
    expect(planMoveOverdueToToday([head], TODAY).moves[0]?.start).toBe("2026-03-25T09:00:00");
  });

  it("moves a weekly series' overdue date to a today it has no date on, skipping the rest", () => {
    // Mon/Wed/Fri, on Tuesday the 24th.
    const head = makePage({ id: "r", isRecurring: true, scheduledStart: "2026-03-16" });
    const rule = makeRule({ rrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR", scheduledStart: "2026-03-02" });
    expect(planSeriesCatchUp(head, rule, "2026-03-24")).toEqual({
      landsOnSeriesDate: false,
      skipDates: ["2026-03-18", "2026-03-20", "2026-03-23"],
    });
  });

  it("skips nothing before a synced series was connected, nor a date it moved", () => {
    const head = makePage({
      id: "r",
      isRecurring: true,
      scheduledStart: "2026-03-21",
      syncedSince: "2026-03-22T08:00:00",
    });
    expect(planSeriesCatchUp(head, makeRule(), TODAY, ["2026-03-23"])).toEqual({
      landsOnSeriesDate: true,
      skipDates: ["2026-03-22", "2026-03-24"],
    });
  });

  it("has nothing to catch up on a series with no date", () => {
    const head = makePage({ id: "r", isRecurring: true, scheduledStart: null });
    expect(planSeriesCatchUp(head, makeRule(), TODAY)).toEqual({
      landsOnSeriesDate: false,
      skipDates: [],
    });
  });
});

describe("moveOverdueToTodayLabel", () => {
  const plan = (over: Partial<ReturnType<typeof planMoveOverdueToToday>>) => ({
    moves: [],
    syncedKept: 0,
    ...over,
  });
  const moves = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      end: undefined,
      isRecurring: false,
      pageId: String(i),
      previousEnd: undefined,
      previousStart: "2026-03-20",
      start: TODAY,
    }));

  it("names the destination when nothing stayed behind", () => {
    expect(moveOverdueToTodayLabel(plan({ moves: moves(4) }))).toBe("Moved 4 pages to today");
    expect(moveOverdueToTodayLabel(plan({ moves: moves(1) }))).toBe("Moved 1 page to today");
  });

  it("reports what stayed behind and why", () => {
    expect(moveOverdueToTodayLabel(plan({ moves: moves(4), syncedKept: 1 }))).toBe(
      "Moved 4 pages to today. Left 1 page set by a synced calendar"
    );
    expect(moveOverdueToTodayLabel(plan({ moves: moves(1), syncedKept: 3 }))).toBe(
      "Moved 1 page to today. Left 3 pages set by a synced calendar"
    );
  });

  it("says so when everything stayed behind", () => {
    expect(moveOverdueToTodayLabel(plan({ syncedKept: 3 }))).toBe(
      "Nothing to move. Left 3 pages set by a synced calendar"
    );
  });

  it("says a repeating page came along", () => {
    const repeating = (n: number) => moves(n).map((m) => ({ ...m, isRecurring: true }));
    expect(moveOverdueToTodayLabel(plan({ moves: [...moves(3), ...repeating(1)] }))).toBe(
      "Moved 4 pages to today, including 1 repeating page"
    );
    expect(moveOverdueToTodayLabel(plan({ moves: [...moves(1), ...repeating(2)] }))).toBe(
      "Moved 3 pages to today, including 2 repeating pages"
    );
    expect(moveOverdueToTodayLabel(plan({ moves: repeating(1), syncedKept: 1 }))).toBe(
      "Moved 1 repeating page to today. Left 1 page set by a synced calendar"
    );
  });

  it("never claims to have moved zero pages", () => {
    expect(moveOverdueToTodayLabel(plan({}))).toBe("Nothing to move");
  });
});
