import type { PageSummary, ViewKey } from "@pikos/core";
import { describe, expect, it } from "vitest";

import { buildCachedList } from "./cachedList";
import type { CachedView } from "./useCachedView";

const TODAY = "2026-06-15";

function page(id: string, day: string): PageSummary {
  return {
    createdAt: "2026-01-01T00:00:00",
    detachIsReversible: false,
    folderId: null,
    id,
    isRecurring: false,
    priority: 0,
    scheduledEnd: null,
    scheduledStart: day,
    scheduleLocked: false,
    sortOrder: 0,
    status: "not_started",
    tags: [],
    title: id,
    updatedAt: "2026-01-01T00:00:00",
  };
}

function dayList(day: string, pages: PageSummary[] | null): CachedView {
  const key: ViewKey = {
    dates: { from: day, until: day },
    scope: { kind: "everywhere" },
    sort: "date",
    zone: "UTC",
  };
  const held = pages ?? [];
  return {
    allIds: () => Promise.resolve(held.map((p) => p.id)),
    ensure: () => undefined,
    ids: held.map((p) => p.id),
    key,
    loading: pages === null,
    pages: held,
    place: () => undefined,
    rows: () => Promise.resolve([]),
    slots: held,
    tail: 0,
    total: held.length,
  };
}

function upcoming(views: CachedView[]) {
  return buildCachedList({
    hiddenIds: new Set(),
    occurrences: [],
    pages: [],
    today: TODAY,
    viewId: "upcoming",
    views,
  });
}

function todayList(overdue: PageSummary[], todays: PageSummary[]) {
  return buildCachedList({
    hiddenIds: new Set(),
    occurrences: [],
    pages: [],
    today: TODAY,
    viewId: "today",
    views: [dayList("2026-06-14", overdue), dayList(TODAY, todays)],
  });
}

describe("buildCachedList", () => {
  it("keeps a row not loaded yet in its place among the loaded ones, and asks for it there", () => {
    const [first, last] = [page("first", TODAY), page("last", TODAY)];
    const unloaded = { id: "middle", key: "slot-middle", placeholder: true } as const;
    const asked: [number, number][] = [];
    const view: CachedView = {
      ...dayList(TODAY, [first, last]),
      ensure: (from, to) => asked.push([from, to]),
      ids: ["first", "middle", "last"],
      slots: [first, unloaded, last],
      total: 3,
    };

    const list = upcoming([view]);
    list.ensure(TODAY, 1, 1);

    expect(list.sections[0]?.slots).toEqual([first, unloaded, last]);
    expect(asked).toEqual([[1, 1]]);
  });

  it("puts a repeating page's occurrence today in by its time", () => {
    const head = {
      ...page("series", "2026-06-14T09:00:00"),
      isRecurring: true,
      syncState: "synced",
    };
    const occurrence = { ...head, originalDate: TODAY, scheduledStart: `${TODAY}T10:00:00` };
    const [early, late] = [page("early", `${TODAY}T08:00:00`), page("late", `${TODAY}T12:00:00`)];

    const list = buildCachedList({
      hiddenIds: new Set(),
      occurrences: [occurrence as PageSummary],
      pages: [head as PageSummary],
      today: TODAY,
      viewId: "today",
      views: [dayList("2026-06-14", []), dayList(TODAY, [early, late])],
    });

    expect(list.pages.map((p) => p.id)).toEqual(["early", "series", "late"]);
    expect(list.sections[1]?.count).toBe(3);
  });

  it("heads today's pages Scheduled under Overdue, so Today isn't said twice", () => {
    const list = todayList([page("late", "2026-06-14")], [page("due", TODAY)]);

    expect(list.sections.map((s) => s.header?.label)).toEqual(["Overdue", "Scheduled"]);
  });

  it("leaves today's pages unheaded when nothing is overdue", () => {
    const list = todayList([], [page("due", TODAY)]);

    expect(list.sections[1]?.header).toBeNull();
  });

  it("draws a view of several lists only once every list has its first rows", () => {
    const first = [page("a", "2026-06-15")];
    const second = [page("b", "2026-06-16")];

    const partial = upcoming([dayList("2026-06-15", first), dayList("2026-06-16", null)]);
    expect(partial.loading).toBe(true);
    expect(partial.pages).toEqual([]);
    expect(partial.sections.every((s) => s.slots.length === 0 && s.header === null)).toBe(true);

    const whole = upcoming([dayList("2026-06-15", first), dayList("2026-06-16", second)]);
    expect(whole.loading).toBe(false);
    expect(whole.pages.map((p) => p.id)).toEqual(["a", "b"]);
  });
});
