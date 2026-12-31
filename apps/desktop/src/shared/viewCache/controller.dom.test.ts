import type { PageSummary, ViewKey } from "@pikos/core";
import { watchWrites } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ViewCacheController } from "./controller";

const inbox: ViewKey = { dates: null, scope: { kind: "inbox" }, sort: "manual", zone: "UTC" };

function newPage(title: string): Parameters<MockStorageAdapter["createPage"]>[0] {
  return { content: "", folderId: null, priority: 0, status: "not_started", tags: [], title };
}

async function setup(pages: number, windowSize = 2) {
  const raw = new MockStorageAdapter();
  for (let i = 0; i < pages; i++) await raw.createPage(newPage(`Page ${i}`));
  const ref: { controller: ViewCacheController | null } = { controller: null };
  const adapter = watchWrites(raw, {
    settled: (method, args) => ref.controller?.writeSettled(method, args),
    started: () => ref.controller?.writeStarted(),
  });
  const controller = new ViewCacheController(adapter, {
    bodyBudgetBytes: Number.MAX_SAFE_INTEGER,
    budgetBytes: Number.MAX_SAFE_INTEGER,
    shadow: true,
    windowSize,
  });
  ref.controller = controller;
  return { adapter, controller, raw };
}

async function settle() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

afterEach(() => {
  window.__PIKOS_SHADOW_MISMATCHES__ = [];
});

describe("ViewCacheController", () => {
  it("keeps loading until the rows on screen are held, a window at a time", async () => {
    const { controller } = await setup(7);
    controller.show([inbox], []);
    controller.want(inbox, 0, 6);
    await settle();
    const entry = controller.cache.entry(inbox);
    expect(entry?.ids).toHaveLength(7);
    expect(entry?.ids.every((id) => controller.store.has(id))).toBe(true);
  });

  it("jumps far past what's loaded by fetching the ids, then only the rows on screen", async () => {
    const { controller } = await setup(20);
    controller.show([inbox], []);
    await settle();
    controller.want(inbox, 17, 19);
    await settle();
    const ids = controller.cache.entry(inbox)?.ids ?? [];
    expect(ids).toHaveLength(20);
    expect(ids.slice(17).every((id) => controller.store.has(id))).toBe(true);
    expect(controller.store.has(ids[10]!)).toBe(false);
  });

  it("refreshes a list jumped far down by its first window and the rows on screen, not every row", async () => {
    const { adapter, controller, raw } = await setup(20);
    controller.show([inbox], []);
    await settle();
    controller.want(inbox, 17, 19);
    await settle();
    const limits: number[] = [];
    const listView = raw.listView.bind(raw);
    raw.listView = (key, after, limit) => {
      limits.push(limit);
      return listView(key, after, limit);
    };
    const asked: string[] = [];
    const getPages = raw.getPages.bind(raw);
    raw.getPages = (ids) => {
      asked.push(...ids);
      return getPages(ids);
    };
    const onScreen = (controller.cache.entry(inbox)?.ids ?? []).slice(17, 20);

    await adapter.createPage(newPage("Added"));
    await settle();

    expect(Math.max(...limits)).toBe(2);
    expect(asked).toEqual(expect.arrayContaining(onScreen));
    expect(onScreen.every((id) => controller.store.has(id))).toBe(true);
  });

  it.each([
    ["within paging reach", 5, 4],
    ["jumped far down", 20, 19],
  ])("keeps every row on screen through a refresh of a list %s", async (_, pages, last) => {
    const { adapter, controller } = await setup(pages);
    controller.show([inbox], []);
    await settle();
    controller.want(inbox, last - 1, last);
    await settle();
    const shown: number[] = [];
    controller.subscribe(() => shown.push(controller.cache.entry(inbox)?.ids.length ?? 0));

    await adapter.createPage(newPage("Added"));
    await settle();

    expect(shown.length).toBeGreaterThan(0);
    expect(Math.min(...shown)).toBeGreaterThan(last);
  });

  it("brings a row a refresh didn't reach back current when it's next on screen", async () => {
    const { controller, raw } = await setup(20);
    controller.show([inbox], []);
    await settle();
    controller.want(inbox, 17, 19);
    await settle();
    const target = controller.cache.entry(inbox)!.ids[18]!;
    controller.want(inbox, 0, 1);
    await settle();

    await raw.updatePage(target, { title: "Changed elsewhere" });
    controller.doorbell();
    await settle();
    expect(controller.store.get(target)?.title).not.toBe("Changed elsewhere");

    controller.want(inbox, 17, 19);
    await settle();
    expect(controller.store.get(target)?.title).toBe("Changed elsewhere");
  });

  it("refreshes the list on screen after a write", async () => {
    const { adapter, controller } = await setup(1);
    controller.show([inbox], []);
    await settle();
    const created = await adapter.createPage(newPage("Added"));
    await settle();
    expect(controller.cache.entry(inbox)?.ids).toContain(created.id);
  });

  it("records a cached list that differs from the database, and nothing when it matches", async () => {
    const { controller, raw } = await setup(2);
    controller.show([inbox], []);
    await settle();
    controller.show([inbox], []);
    await settle();
    expect(window.__PIKOS_SHADOW_MISMATCHES__ ?? []).toEqual([]);

    // A write the controller doesn't hear about, as from another process before the doorbell.
    await raw.createPage(newPage("Behind its back"));
    controller.show([inbox], []);
    await settle();
    expect(window.__PIKOS_SHADOW_MISMATCHES__).toHaveLength(1);
  });

  it("skips the check while a write is in flight", async () => {
    const { controller, raw } = await setup(2);
    controller.show([inbox], []);
    await settle();
    await raw.createPage(newPage("Committed, not yet settled"));
    controller.writeStarted();
    controller.show([inbox], []);
    await settle();
    expect(window.__PIKOS_SHADOW_MISMATCHES__ ?? []).toEqual([]);
  });
});

describe("ViewCacheController shown twice before its first window lands", () => {
  it("doesn't check a list that is still loading", async () => {
    const { controller } = await setup(2);
    controller.show([inbox], []);
    controller.show([inbox], []);
    await settle();
    expect(window.__PIKOS_SHADOW_MISMATCHES__ ?? []).toEqual([]);
  });
});

describe("ViewCacheController calendar ranges", () => {
  const start = "2026-06-01T00:00:00Z";
  const end = "2026-06-08T00:00:00Z";

  it("holds a range's pages, done ones too, and every series head", async () => {
    const { adapter, controller } = await setup(0);
    const open = await adapter.createPage({
      ...newPage("Dentist"),
      scheduledStart: "2026-06-03T09:00:00",
    });
    const done = await adapter.createPage({
      ...newPage("Filed taxes"),
      scheduledStart: "2026-06-04T09:00:00",
      status: "done",
    });
    await adapter.createPage({ ...newPage("Next month"), scheduledStart: "2026-07-03T09:00:00" });
    await settle();
    controller.showRange(start, end);
    await settle();
    const ids = controller.rangePages(start, end).map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([open.id, done.id]));
    expect(ids).toHaveLength(2);
  });

  it("shows a page an edit dates into the range on screen before its write lands", async () => {
    const { adapter, controller } = await setup(0);
    const dropped = await adapter.createPage(newPage("Dropped from the list"));
    controller.store.confirm([dropped]);
    controller.showRange(start, end);
    await settle();

    controller.mirror.capture(() =>
      controller.mirror.patch(dropped.id, { scheduledStart: "2026-06-03T12:00:00" })
    );

    expect(controller.rangePages(start, end).map((p) => p.id)).toContain(dropped.id);
  });

  it("refetches the range on screen after a write", async () => {
    const { adapter, controller } = await setup(0);
    controller.showRange(start, end);
    await settle();
    const added = await adapter.createPage({
      ...newPage("Added"),
      scheduledStart: "2026-06-05T10:00:00",
    });
    await settle();
    expect(controller.rangePages(start, end).map((p) => p.id)).toContain(added.id);
  });

  it("keeps the range on screen when hidden, so showing it again needs no fetch", async () => {
    const { adapter, controller, raw } = await setup(0);
    const later: [string, string] = ["2026-06-08T00:00:00Z", "2026-06-15T00:00:00Z"];
    const dentist = await adapter.createPage({
      ...newPage("Dentist"),
      scheduledStart: "2026-06-03T09:00:00",
    });
    controller.showRange(...later);
    await settle();
    controller.showRange(start, end);
    await settle();
    controller.hideRanges();
    const fetched: (string | null)[] = [];
    const listRange = raw.listRange.bind(raw);
    raw.listRange = (...args) => {
      fetched.push(args[0]);
      return listRange(...args);
    };

    expect(controller.rangeLoaded(...later)).toBe(false);

    controller.showRange(start, end);
    expect(controller.rangeLoaded(start, end)).toBe(true);
    expect(controller.rangePages(start, end).map((p) => p.id)).toEqual([dentist.id]);
    await settle();
    expect(fetched).toEqual([]);
  });

  it("reloads a kept range a write marked stale while the calendar was hidden", async () => {
    const { adapter, controller } = await setup(0);
    controller.showRange(start, end);
    await settle();
    controller.hideRanges();
    const added = await adapter.createPage({
      ...newPage("Added while away"),
      scheduledStart: "2026-06-05T10:00:00",
    });
    await settle();

    controller.showRange(start, end);
    await settle();
    expect(controller.rangePages(start, end).map((p) => p.id)).toContain(added.id);
  });

  it("loads a range ahead of the calendar's first showing, so it shows with no fetch", async () => {
    const { adapter, controller, raw } = await setup(0);
    const dentist = await adapter.createPage({
      ...newPage("Dentist"),
      scheduledStart: "2026-06-03T09:00:00",
    });
    await controller.loadSeriesHeads();
    controller.preloadRange(start, end);
    await settle();
    const fetched: (string | null)[] = [];
    const listRange = raw.listRange.bind(raw);
    raw.listRange = (...args) => {
      fetched.push(args[0]);
      return listRange(...args);
    };

    controller.showRange(start, end);
    expect(controller.rangeLoaded(start, end)).toBe(true);
    expect(controller.rangePages(start, end).map((p) => p.id)).toEqual([dentist.id]);
    await settle();
    expect(fetched).toEqual([]);
  });

  it("leaves the preload to the calendar while it shows a range", async () => {
    const { controller, raw } = await setup(0);
    const fetched: (string | null)[] = [];
    const listRange = raw.listRange.bind(raw);
    raw.listRange = (...args) => {
      fetched.push(args[0]);
      return listRange(...args);
    };

    controller.showRange(start, end);
    controller.preloadRange(start, end);
    await settle();
    expect(fetched).toEqual([start]);
  });
});

describe("ViewCacheController series heads", () => {
  it("gives a range every series head, even one dated outside it", async () => {
    const { adapter, controller } = await setup(0);
    const head = await adapter.createPage({
      ...newPage("Standup"),
      scheduledStart: "2026-05-04T09:00:00",
    });
    await adapter.createRecurrenceRule({
      pageId: head.id,
      rrule: "FREQ=WEEKLY;BYDAY=MO",
      scheduledStart: "2026-05-04T09:00:00",
      timezone: "UTC",
    });
    await settle();
    controller.showRange("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z");
    await settle();
    const ids = controller
      .rangePages("2026-06-01T00:00:00Z", "2026-06-08T00:00:00Z")
      .map((p) => p.id);
    expect(ids).toContain(head.id);
  });
});

describe("ViewCacheController range races", () => {
  it("keeps a range's newer load when an older one lands after it", async () => {
    const { adapter, controller, raw } = await setup(0);
    const start = "2026-06-01T00:00:00Z";
    const end = "2026-06-08T00:00:00Z";
    const real = raw.listRange.bind(raw);
    const held: Array<() => void> = [];
    raw.listRange = (...args) =>
      new Promise((resolve) => {
        const answer = real(...args);
        held.push(() => void answer.then(resolve));
      });

    controller.showRange(start, end);
    await settle();
    const added = await adapter.createPage({
      ...newPage("Added"),
      scheduledStart: "2026-06-03T09:00:00",
    });
    await settle();
    raw.listRange = real;
    const [older, newer] = held;
    newer?.();
    await settle();
    older?.();
    await settle();
    expect(controller.rangePages(start, end).map((p) => p.id)).toContain(added.id);
  });

  it("keeps a page made by a click while its date is still on the way to the database", async () => {
    const { adapter, controller } = await setup(0);
    const start = "2026-06-01T00:00:00Z";
    const end = "2026-06-08T00:00:00Z";
    controller.showRange(start, end);
    await settle();

    const made = await adapter.createPage(newPage("Lunch"));
    controller.adoptCreated(made);
    controller.mirror.capture(() =>
      controller.mirror.patch(made.id, { scheduledStart: "2026-06-03T12:00:00" })
    );
    await settle();

    expect(controller.rangePages(start, end).map((p) => p.id)).toContain(made.id);
  });

  it("keeps a page in the range when a load that a write overlapped lands without it", async () => {
    const { adapter, controller, raw } = await setup(0);
    const start = "2026-06-01T00:00:00Z";
    const end = "2026-06-08T00:00:00Z";
    const lunch = await adapter.createPage({
      ...newPage("Lunch"),
      scheduledStart: "2026-06-03T12:00:00",
    });
    controller.showRange(start, end);
    await settle();
    const held: Array<(rows: PageSummary[]) => void> = [];
    raw.listRange = () => new Promise((resolve) => held.push(resolve));

    await adapter.createPage(newPage("Starts a load"));
    await settle();
    await adapter.createPage(newPage("Overlaps it"));
    held[0]?.([]);
    await settle();

    expect(controller.rangePages(start, end).map((p) => p.id)).toContain(lunch.id);
  });
});

describe("ViewCacheController after its own writes", () => {
  it("refetches only the row when a write touches its body alone, as an autosave does", async () => {
    const { adapter, controller } = await setup(3);
    controller.show([inbox], []);
    await settle();
    const id = controller.cache.entry(inbox)?.ids[0] ?? "";
    const before = controller.store.get(id)?.rowSeq;
    const fetches = controller.listFetches;

    await adapter.updatePage(id, { baseContent: "", content: '{"type":"doc"}' });
    await settle();
    expect(controller.listFetches).toBe(fetches);
    expect(controller.store.get(id)?.rowSeq).not.toBe(before);
  });

  it("refreshes nothing after a write that changed nothing", async () => {
    const { adapter, controller } = await setup(3);
    controller.show([inbox], []);
    await settle();
    await adapter.recomputeRecurringSchedules();
    await settle();
    const fetches = controller.listFetches;
    await adapter.recomputeRecurringSchedules();
    await settle();
    expect(controller.listFetches).toBe(fetches);
  });

  it("refreshes on the doorbell only when another writer moved the counter", async () => {
    const { controller, raw } = await setup(2);
    controller.show([inbox], []);
    await settle();
    controller.doorbell();
    await settle();
    const fetches = controller.listFetches;

    controller.doorbell();
    await settle();
    expect(controller.listFetches).toBe(fetches);

    const outside = await raw.createPage(newPage("From the CLI"));
    controller.doorbell();
    await settle();
    expect(controller.cache.entry(inbox)?.total).toBe(3);
    expect(await controller.allIds(inbox)).toContain(outside.id);
  });
});

describe("ViewCacheController when another process trashes a page", () => {
  it("tells its listeners the workspace changed, and answers the page as gone", async () => {
    const { controller, raw } = await setup(2);
    controller.show([inbox], []);
    await settle();
    controller.doorbell();
    await settle();
    const [id] = await controller.allIds(inbox);
    expect(await controller.rows([id!])).toHaveLength(1);

    let changes = 0;
    controller.onOutsideChange(() => changes++);
    await raw.softDeletePage(id!);
    controller.doorbell();
    await settle();
    expect(changes).toBe(1);
    expect(await controller.currentRows([id!])).toEqual([]);
  });

  it("reads a held page fresh when asked for its current state, before any refresh marks it", async () => {
    const { controller, raw } = await setup(2);
    controller.show([inbox], []);
    await settle();
    const [id] = await controller.allIds(inbox);
    expect(await controller.rows([id!])).toHaveLength(1);

    await raw.softDeletePage(id!);
    expect(await controller.rows([id!])).toHaveLength(1);
    expect(await controller.currentRows([id!])).toEqual([]);
  });
});

describe("ViewCacheController bodies", () => {
  async function withPages(count: number) {
    const made = await setup(0);
    const ids: string[] = [];
    for (let i = 0; i < count; i++) ids.push((await made.adapter.createPage(newPage(`P${i}`))).id);
    await settle();
    made.controller.doorbell();
    await settle();
    const reads = { full: 0, newer: 0 };
    const getPage = made.raw.getPage.bind(made.raw);
    const getPageIfNewer = made.raw.getPageIfNewer.bind(made.raw);
    made.raw.getPage = (id) => ((reads.full += 1), getPage(id));
    made.raw.getPageIfNewer = (id, known) => ((reads.newer += 1), getPageIfNewer(id, known));
    return { ...made, ids, reads };
  }

  it("opens a page again from memory, with no database call, while nothing outside changed", async () => {
    const { controller, ids, reads } = await withPages(1);
    await controller.body(ids[0]!);
    await controller.body(ids[0]!);
    expect(reads).toEqual({ full: 1, newer: 0 });
  });

  it("asks only for a newer copy once another writer has changed something", async () => {
    const { controller, ids, raw, reads } = await withPages(1);
    await controller.body(ids[0]!);
    await raw.updatePage(ids[0]!, { title: "Renamed elsewhere" });
    controller.doorbell();
    await settle();
    const page = await controller.body(ids[0]!);
    expect(reads).toEqual({ full: 1, newer: 1 });
    expect(page?.title).toBe("Renamed elsewhere");
  });

  it("joins the prefetch its hover started", async () => {
    const { controller, ids, reads } = await withPages(1);
    controller.prefetch(ids[0]!);
    await controller.body(ids[0]!);
    expect(reads.full).toBe(1);
  });

  it("keeps one prefetch in flight, the latest hover replacing the one waiting", async () => {
    const { controller, ids, reads } = await withPages(3);
    controller.prefetch(ids[0]!);
    controller.prefetch(ids[1]!);
    controller.prefetch(ids[2]!);
    await settle();
    expect(reads.full).toBe(2);
    await controller.body(ids[2]!);
    expect(reads.full).toBe(2);
  });

  it("rejects a read that failed rather than calling the page gone", async () => {
    const { controller, ids, raw } = await withPages(1);
    raw.getPage = () => Promise.reject(new Error("database is locked"));

    await expect(controller.body(ids[0]!)).rejects.toThrow("database is locked");
  });

  it("reads again after a failed read, rather than holding the failure", async () => {
    const { controller, ids, raw } = await withPages(1);
    const getPage = raw.getPage.bind(raw);
    raw.getPage = () => Promise.reject(new Error("database is locked"));
    await controller.body(ids[0]!).catch(() => undefined);
    raw.getPage = getPage;

    expect((await controller.body(ids[0]!))?.id).toBe(ids[0]);
  });

  it("keeps a held body current with what the app saved to it", async () => {
    const { adapter, controller, ids, reads } = await withPages(1);
    await controller.body(ids[0]!);
    await adapter.updatePage(ids[0]!, { content: '{"type":"doc","content":[]}' });
    await settle();
    const page = await controller.body(ids[0]!);
    expect(page?.content).toBe('{"type":"doc","content":[]}');
    expect(reads).toEqual({ full: 1, newer: 0 });
  });
});

describe("ViewCacheController tags", () => {
  it("brings the tags on the next refresh after their first load failed", async () => {
    const { adapter, controller, raw } = await setup(0);
    const listTags = raw.listTags.bind(raw);
    raw.listTags = () => Promise.reject(new Error("database is locked"));
    let names: string[] = [];
    controller.onTags((tags) => (names = tags.map((t) => t.name)));
    await controller.loadTags();
    raw.listTags = listTags;

    await adapter.createPage({ ...newPage("Tagged"), tags: ["work"] });
    await settle();

    expect(names).toEqual(["work"]);
  });
});

describe("ViewCacheController when the day turns", () => {
  it("has the starter pages lose the dates that just passed", async () => {
    vi.useFakeTimers({ now: new Date(2026, 8, 16, 23, 59) });
    const { raw } = await setup(0);
    const clear = vi.spyOn(raw, "clearLapsedFirstRunDates");

    await vi.advanceTimersByTimeAsync(30_000);
    expect(clear).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();

    expect(clear).toHaveBeenCalledOnce();
  });
});
