import { describe, expect, it } from "vitest";

import { pinViewerZone } from "../test/pinViewerZone";
import type { PageSummary } from "../types";
import { makePage } from "./calendar.testHelpers";
import {
  CASCADE_OFFSET_PCT,
  COMPACT_BLOCK_HEIGHT,
  DEFAULT_COLLAPSE_CONFIG,
  GRID_HEIGHT,
  GRID_START_HOUR,
  HOUR_HEIGHT,
  OVERFLOW_MIN_WIDTH_PX,
  TITLE_MIN_WIDTH_PX,
} from "./calendarConstants";
import {
  buildCollapseGeometry,
  collapsedBandInnerOffset,
  computeCalendarMetrics,
  fallsShortOf,
} from "./calendarGeometry";
import {
  buildDayBlocks,
  type CalendarBlock,
  collapseUnderWidth,
  remapBlocksForCollapse,
  setUnplaceablePageReporter,
  timedPagesByDay,
  timedPagesInRange,
  uncoveredHeight,
  warmBlockInstants,
} from "./calendarLayout";
import { CALENDAR_DENSITY_STEPS, type CalendarDensity } from "./dayCount";

const idsOf = (blocks: CalendarBlock[]) => blocks.map((b) => b.page.id);

describe("collapseUnderWidth", () => {
  const day = new Date(2026, 2, 15);
  /** A week column at 1440 with the sidebar and list open, and at 1024, where the week shows
   *  five days. */
  const WEEK_COLUMN_1440 = 125;
  const WEEK_COLUMN_1024 = 100;
  /** The title and time rows of a stacked block, which a pill must leave clear. */
  const TITLE_ROWS_PX = 40;

  function page(title: string, from: string, to?: string) {
    return makePage({
      id: title.toLowerCase().replace(/\W+/g, "-"),
      scheduledStart: `2026-03-15T${from}:00`,
      title,
      ...(to ? { scheduledEnd: `2026-03-15T${to}:00` } : {}),
    });
  }

  function layout(pages: PageSummary[], columnWidth: number, zoom = 1) {
    const metrics = computeCalendarMetrics(64, zoom);
    return collapseUnderWidth(
      buildDayBlocks(pages, day, metrics),
      columnWidth,
      metrics.compactBlockHeight,
      zoom
    );
  }

  const titles = (blocks: CalendarBlock[]) => blocks.map((b) => b.page.title);
  const px = (pct: number, columnWidth: number) => (pct / 100) * columnWidth;
  const byTitle = (blocks: CalendarBlock[], title: string) =>
    blocks.find((b) => b.page.title === title)!;

  /** Every page is drawn or in exactly one pill; nothing drawn is under the floor unless it
   *  starts the column; no pill sits on a drawn title or another pill. */
  function expectSound(
    pages: PageSummary[],
    { pills, visible }: ReturnType<typeof layout>,
    columnWidth: number,
    zoom = 1
  ) {
    const shown = [...visible, ...pills.flatMap((p) => p.blocks)].map((b) => b.page.id);
    expect(shown.sort()).toEqual(pages.map((p) => p.id).sort());
    for (const b of visible) {
      if (b.leftPct > 0) {
        expect(px(b.widthPct, columnWidth)).toBeGreaterThanOrEqual(
          OVERFLOW_MIN_WIDTH_PX * zoom - 0.01
        );
      }
    }
    const span = (leftPct: number, widthPct: number) =>
      [px(leftPct, columnWidth), px(leftPct + widthPct, columnWidth)] as const;
    pills.forEach((pill, i) => {
      const [x0, x1] = span(pill.leftPct, pill.widthPct);
      const crosses = (left: number, right: number, top: number, bottom: number) =>
        left < x1 - 0.5 && x0 + 0.5 < right && top < pill.top + pill.height && pill.top < bottom;
      for (const b of visible) {
        const titleBottom =
          b.top + (b.isCompact ? b.height : Math.min(b.height, TITLE_ROWS_PX * zoom));
        expect(crosses(...span(b.leftPct, b.widthPct), b.top, titleBottom), b.page.title).toBe(
          false
        );
      }
      for (const other of pills.slice(i + 1)) {
        expect(
          crosses(...span(other.leftPct, other.widthPct), other.top, other.top + other.height)
        ).toBe(false);
      }
      expect(pill.top).toBeGreaterThanOrEqual(Math.min(...pill.blocks.map((b) => b.top)));
    });
  }

  it("leaves blocks as they are until the column is measured", () => {
    const blocks = buildDayBlocks([page("A", "09:00", "10:00"), page("B", "09:00", "10:00")], day);
    const { pills, visible } = collapseUnderWidth(blocks, 0);
    expect(visible).toBe(blocks);
    expect(pills).toEqual([]);
  });

  it("draws short meetings back to back inside a longer page, each on its own row", () => {
    const pages = [
      page("Deep work", "09:00", "12:00"),
      page("First", "10:00", "10:30"),
      page("Second", "10:30", "11:00"),
      page("Third", "11:00", "11:30"),
    ];
    for (const width of [WEEK_COLUMN_1440, 200, 400]) {
      const { pills, visible } = layout(pages, width);
      expect(pills).toEqual([]);
      const lefts = ["First", "Second", "Third"].map((title) => byTitle(visible, title).leftPct);
      expect(new Set(lefts).size).toBe(1);
    }
  });

  it("draws the morning at full width once a page from the night before has ended", () => {
    const sleep = makePage({
      id: "sleep",
      scheduledEnd: "2026-03-15T06:00:00",
      scheduledStart: "2026-03-14T22:00:00",
      title: "Sleep",
    });
    const { visible } = layout([sleep, page("Run", "06:30", "07:30")], WEEK_COLUMN_1440);

    expect(byTitle(visible, "Run").leftPct).toBe(0);
  });

  it("keeps a late pill above the bottom of the drawn hours", () => {
    const metrics = computeCalendarMetrics(64, 1);
    const pages = ["A", "B", "C", "D"].map((title) => page(title, "22:45", "23:45"));
    const { pills } = collapseUnderWidth(
      buildDayBlocks(pages, day, metrics),
      WEEK_COLUMN_1440,
      metrics.compactBlockHeight,
      1,
      metrics.gridHeight
    );

    expect(pills).toHaveLength(1);
    expect(pills[0]!.top + pills[0]!.height).toBeLessThanOrEqual(metrics.gridHeight);
  });

  it("keeps a pill tall enough for its label at a larger text size", () => {
    const zoom = 28 / 13;
    const metrics = computeCalendarMetrics(40, zoom);
    const pages = ["A", "B", "C", "D"].map((title) => page(title, "09:00", "09:15"));
    const { pills } = collapseUnderWidth(
      buildDayBlocks(pages, day, metrics),
      WEEK_COLUMN_1440,
      metrics.compactBlockHeight,
      zoom,
      metrics.gridHeight
    );

    expect(pills[0]!.height).toBeCloseTo(14 * zoom);
  });

  it("draws every page of a chain where no more than three run at once", () => {
    const pages = [
      page("Page 1", "17:00", "19:00"),
      page("Page 2", "17:45", "19:15"),
      page("Page 4", "18:30", "19:00"),
      page("Page 3", "19:30", "21:00"),
    ];
    const result = layout(pages, WEEK_COLUMN_1440);

    expect(result.pills).toEqual([]);
    expect(titles(result.visible)).toEqual(["Page 1", "Page 2", "Page 4", "Page 3"]);
    const page4 = byTitle(result.visible, "Page 4");
    expect(page4.leftPct).toBe(2 * CASCADE_OFFSET_PCT);
    expect(px(page4.widthPct, WEEK_COLUMN_1440)).toBeCloseTo(95);
    expect(byTitle(result.visible, "Page 3").leftPct).toBe(0);
  });

  it("indents a staircase past what's running and folds the shorter of a colliding pair", () => {
    // Plan and Review start too close for two title rows, so they share the column side by side.
    const pages = [
      page("Plan", "09:00", "10:00"),
      page("Review", "09:30", "11:00"),
      page("Call Sam", "10:15", "10:45"),
      page("Write up", "10:30", "12:00"),
    ];
    const result = layout(pages, WEEK_COLUMN_1440);

    expect(titles(result.visible)).toEqual(["Plan", "Review", "Write up"]);
    expect(byTitle(result.visible, "Plan").leftPct).toBe(0);
    expect(byTitle(result.visible, "Review").leftPct).toBe(50);
    const writeUp = byTitle(result.visible, "Write up");
    expect(writeUp.leftPct).toBe(CASCADE_OFFSET_PCT);
    expect(result.pills).toHaveLength(1);
    expect(titles(result.pills[0]!.blocks)).toEqual(["Call Sam"]);
    expect(result.pills[0]!.when).toBe("at 10:15am");
    // Nothing is free near it, so it sits at its own time on the body of a page drawn there.
    expect(result.pills[0]!.top).toBe(10.25 * HOUR_HEIGHT);
    expectSound(pages, result, WEEK_COLUMN_1440);
  });

  it("splits same-start pages longest first and folds the shortest into free space after them", () => {
    const pages = [
      page("Call dentist", "13:00", "13:15"),
      page("Deep work", "13:00", "16:00"),
      page("Review", "13:00", "14:00"),
      page("Standup", "13:00", "13:30"),
    ];
    const result = layout(pages, WEEK_COLUMN_1440);

    expect(titles(result.visible)).toEqual(["Deep work", "Review"]);
    expect(result.visible.map((b) => [b.leftPct, b.widthPct])).toEqual([
      [0, 50],
      [50, 50],
    ]);
    const [pill] = result.pills;
    expect(titles(pill!.blocks)).toEqual(["Standup", "Call dentist"]);
    expect(pill!.when).toBe("at 1pm");
    const review = byTitle(result.visible, "Review");
    expect(pill!.top).toBe(review.top + review.height);
    expectSound(pages, result, WEEK_COLUMN_1440);
  });

  it("folds the shortest of a split slot and keeps the survivors earliest on the left", () => {
    const pages = [
      page("Call dentist", "09:00", "09:15"),
      page("Deep work", "09:10", "11:10"),
      page("Review", "09:20", "10:20"),
    ];
    const result = layout(pages, WEEK_COLUMN_1440);

    expect(titles(result.visible)).toEqual(["Deep work", "Review"]);
    expect(result.visible.map((b) => [b.leftPct, b.widthPct])).toEqual([
      [0, 50],
      [50, 50],
    ]);
    expect(titles(result.pills[0]!.blocks)).toEqual(["Call dentist"]);
    expectSound(pages, result, WEEK_COLUMN_1440);
  });

  it("gives every same-start page its share of a column wide enough for them", () => {
    const pages = [
      page("Call dentist", "13:00", "13:15"),
      page("Deep work", "13:00", "16:00"),
      page("Review", "13:00", "14:00"),
      page("Standup", "13:00", "13:30"),
    ];
    const result = layout(pages, 880);

    expect(result.pills).toEqual([]);
    expect(titles(result.visible)).toEqual(["Deep work", "Review", "Standup", "Call dentist"]);
    expect(result.visible.map((b) => b.widthPct)).toEqual([25, 25, 25, 25]);
  });

  it("draws short pages over a long one, indented so the long one's title shows", () => {
    const pages = [
      page("Offsite", "08:00", "18:00"),
      page("Coffee", "10:00", "10:30"),
      page("Lunch", "13:00", "14:00"),
      page("Retro", "15:15", "16:00"),
    ];
    const result = layout(pages, WEEK_COLUMN_1440);

    expect(result.pills).toEqual([]);
    expect(byTitle(result.visible, "Offsite").widthPct).toBe(100);
    for (const title of ["Coffee", "Lunch", "Retro"]) {
      expect(byTitle(result.visible, title).leftPct).toBe(CASCADE_OFFSET_PCT);
    }
  });

  it("keeps a pill by the pages it folds, not where the overlap began", () => {
    const pages = [
      page("Offsite", "08:00", "18:00"),
      page("Standup", "09:00", "09:30"),
      page("Sync", "09:00", "10:00"),
      page("Retro", "15:00", "16:00"),
      page("Notes", "15:00", "15:30"),
    ];
    const result = layout(pages, WEEK_COLUMN_1440);

    expect(result.pills.map((p) => [titles(p.blocks), p.when])).toEqual([
      [["Standup"], "at 9am"],
      [["Notes"], "at 3pm"],
    ]);
    const [morning, afternoon] = result.pills;
    expect(morning!.top).toBeGreaterThanOrEqual(9 * HOUR_HEIGHT);
    expect(morning!.top).toBeLessThan(11 * HOUR_HEIGHT);
    expect(afternoon!.top).toBeGreaterThanOrEqual(15 * HOUR_HEIGHT);
    expect(afternoon!.top).toBeLessThan(17 * HOUR_HEIGHT);
    expectSound(pages, result, WEEK_COLUMN_1440);
  });

  it("folds a deep page only when the column is too narrow for it", () => {
    const pages = ["09:00", "09:45", "10:30", "11:15", "12:00"].map((from, i) =>
      page(`Step ${i}`, from, "13:00")
    );

    const wide = layout(pages, WEEK_COLUMN_1440);
    expect(wide.pills).toEqual([]);
    expect(px(byTitle(wide.visible, "Step 4").widthPct, WEEK_COLUMN_1440)).toBeCloseTo(65);

    const narrow = layout(pages, WEEK_COLUMN_1024);
    expect(titles(narrow.visible)).toEqual(["Step 0", "Step 1", "Step 2", "Step 3"]);
    expect(narrow.pills.map((p) => [titles(p.blocks), p.when])).toEqual([[["Step 4"], "at 12pm"]]);
    expectSound(pages, narrow, WEEK_COLUMN_1024);
  });

  it("keeps a page moved onto its own repeat ahead of the repeat, whatever order they arrive in", () => {
    const moved = makePage({
      id: "series",
      isRecurring: true,
      scheduledEnd: "2026-03-15T09:30:00",
      scheduledStart: "2026-03-15T09:00:00",
      title: "Standup",
    });
    const occurrence = { ...moved, originalDate: "2026-03-15" } as PageSummary;

    for (const pages of [
      [moved, occurrence],
      [occurrence, moved],
    ]) {
      const { pills, visible } = layout(pages, WEEK_COLUMN_1024);
      expect(visible).toHaveLength(1);
      expect("originalDate" in visible[0]!.page).toBe(false);
      expect(pills[0]!.blocks.map((b) => "originalDate" in b.page)).toEqual([true]);
    }
  });

  // qa: CAL-29
  it("draws two of three same-time pages and folds the third, with nothing under the pill", () => {
    const pages = [
      page("First", "10:00", "11:00"),
      page("Second", "10:00", "11:00"),
      page("Third", "10:00", "11:00"),
    ];
    const result = layout(pages, WEEK_COLUMN_1440);

    expect(titles(result.visible)).toEqual(["First", "Second"]);
    expect(result.pills.map((p) => [titles(p.blocks), p.when])).toEqual([[["Third"], "at 10am"]]);
    expectSound(pages, result, WEEK_COLUMN_1440);
  });

  // qa: CAL-30
  it("keeps the title of a page overlapped half an hour in at a large text size", () => {
    const pages = [page("Tax", "09:00", "10:00"), page("Standup", "09:30", "10:00")];
    const textSizeAndColumn = [
      [20, 120],
      [28, 140],
    ] as const;

    for (const [textSize, column] of textSizeAndColumn) {
      const zoom = textSize / 14;
      const result = layout(pages, column, zoom);

      expect(titles(result.visible)).toEqual(["Tax"]);
      expect(px(result.visible[0]!.widthPct, column)).toBeGreaterThanOrEqual(
        TITLE_MIN_WIDTH_PX * zoom
      );
      expect(result.pills.map((p) => titles(p.blocks))).toEqual([["Standup"]]);
      expectSound(pages, result, column, zoom);
    }
  });

  it("names the span of starts when folded pages start apart, and drops the time when it can't fit", () => {
    const pages = [
      page("Plan", "09:00", "12:00"),
      page("Big", "09:00", "11:00"),
      page("A", "09:15", "10:00"),
      page("B", "09:30", "10:00"),
    ];
    const wide = layout(pages, WEEK_COLUMN_1440).pills;
    expect(wide.map((p) => [titles(p.blocks), p.when, p.countOnly])).toEqual([
      [["A", "B"], "9:15–9:30am", false],
    ]);

    const tight = layout(pages, 70).pills;
    expect(tight.map((p) => p.countOnly)).toEqual([true]);
    expect(px(tight[0]!.widthPct, 70)).toBeLessThanOrEqual(70);
  });

  it("holds its invariants over many random days at week and day widths", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed / 2_147_483_647;
    };
    const clock = (minutes: number) =>
      `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

    for (let run = 0; run < 300; run++) {
      const count = 2 + Math.floor(random() * 9);
      const pages = Array.from({ length: count }, (_, i) => {
        const start = 8 * 60 + Math.floor(random() * 32) * 15;
        const length = [0, 15, 30, 45, 60, 90, 180][Math.floor(random() * 7)]!;
        return makePage({
          id: `p${i}`,
          scheduledStart: `2026-03-15T${clock(start)}:00`,
          title: `P${i}`,
          ...(length ? { scheduledEnd: `2026-03-15T${clock(start + length)}:00` } : {}),
        });
      });
      for (const width of [WEEK_COLUMN_1024, WEEK_COLUMN_1440, 880]) {
        expectSound(pages, layout(pages, width), width);
      }
    }
  });
});

describe("buildDayBlocks", () => {
  const day = new Date(2026, 2, 15);

  it("single timed event → full-width, left 0", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-15T10:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "Meeting",
      }),
    ];
    const blocks = buildDayBlocks(pages, day);
    expect(blocks).toHaveLength(1);
    const b = blocks[0]!;
    expect(b.top).toBe((9 - GRID_START_HOUR) * HOUR_HEIGHT);
    expect(b.height).toBe(HOUR_HEIGHT);
    expect(b.leftPct).toBe(0);
    expect(b.widthPct).toBe(100);
    expect(b.isCompact).toBe(false);
  });

  describe("for a viewer in UTC", () => {
    pinViewerZone("UTC");

    it("synced (locked) timed event renders absolute in the viewer zone; native floats", () => {
      // A native 3pm event floats; a synced one is absolute, so with a UTC viewer 15:00 PDT sits
      // at 22:00. The shift is gated on scheduleLocked.
      const day = new Date(2026, 2, 15);
      const native = makePage({
        id: "native",
        scheduledStart: "2026-03-15T15:00:00",
        timezone: "America/Los_Angeles",
        title: "Native 3pm",
      });
      const synced = makePage({
        detachIsReversible: false,
        id: "synced",
        scheduledStart: "2026-03-15T15:00:00",
        scheduleLocked: true,
        timezone: "America/Los_Angeles",
        title: "Synced 3pm PT",
      });
      const blocks = buildDayBlocks([native, synced], day);
      const n = blocks.find((b) => b.page.id === "native")!;
      const s = blocks.find((b) => b.page.id === "synced")!;
      expect(n.top).toBe((15 - GRID_START_HOUR) * HOUR_HEIGHT);
      expect(s.top).toBe((22 - GRID_START_HOUR) * HOUR_HEIGHT);
      expect(s.startDate.getUTCHours()).toBe(22);
    });
  });

  it("all-day synced event never shifts", () => {
    const synced = makePage({
      detachIsReversible: false,
      id: "allday",
      scheduledStart: "2026-03-15",
      scheduleLocked: true,
      timezone: "Asia/Tokyo",
      title: "All-day synced",
    });
    expect(buildDayBlocks([synced], day)).toHaveLength(0);
  });

  it("two overlapping events with far tops → cascade (host full width, guest indented)", () => {
    const pages = [
      makePage({
        id: "a",
        scheduledEnd: "2026-03-15T11:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "A",
      }),
      makePage({
        id: "b",
        scheduledEnd: "2026-03-15T11:30:00",
        scheduledStart: "2026-03-15T10:00:00",
        title: "B",
      }),
    ];
    const blocks = buildDayBlocks(pages, day);
    expect(blocks).toHaveLength(2);
    const a = blocks.find((b) => b.page.id === "a")!;
    const b = blocks.find((b) => b.page.id === "b")!;
    expect(a.leftPct).toBe(0);
    expect(a.widthPct).toBe(100);
    expect(b.leftPct).toBe(CASCADE_OFFSET_PCT);
    expect(b.widthPct).toBe(100 - CASCADE_OFFSET_PCT);
  });

  it("two overlapping events with close tops → split 50/50 (would collide cascading)", () => {
    const pages = [
      makePage({
        id: "a",
        scheduledEnd: "2026-03-15T10:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "A",
      }),
      makePage({
        id: "b",
        scheduledEnd: "2026-03-15T10:30:00",
        scheduledStart: "2026-03-15T09:30:00",
        title: "B",
      }),
    ];
    const blocks = buildDayBlocks(pages, day);
    expect(blocks).toHaveLength(2);
    blocks.forEach((b) => expect(b.widthPct).toBe(50));
    const lefts = blocks.map((b) => b.leftPct).sort((x, y) => x - y);
    expect(lefts).toEqual([0, 50]);
  });

  it("close-top events split earliest on the left, a later longer page to the right", () => {
    const pages = [
      makePage({
        id: "late",
        scheduledEnd: "2026-03-15T12:00:00",
        scheduledStart: "2026-03-15T09:30:00",
        title: "Review",
      }),
      makePage({
        id: "early",
        scheduledEnd: "2026-03-15T10:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "Plan",
      }),
    ];
    const byId = Object.fromEntries(buildDayBlocks(pages, day).map((b) => [b.page.id, b]));

    expect(byId["early"]!.leftPct).toBe(0);
    expect(byId["late"]!.leftPct).toBe(50);
  });

  it("three close-top events → three side by side, earliest first, at the depths the phone shares", () => {
    const pages = [
      makePage({
        id: "a",
        scheduledEnd: "2026-03-15T10:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "A",
      }),
      makePage({
        id: "b",
        scheduledEnd: "2026-03-15T10:00:00",
        scheduledStart: "2026-03-15T09:15:00",
        title: "B",
      }),
      makePage({
        id: "c",
        scheduledEnd: "2026-03-15T10:00:00",
        scheduledStart: "2026-03-15T09:30:00",
        title: "C",
      }),
    ];
    const blocks = buildDayBlocks(pages, day);
    const byId = Object.fromEntries(blocks.map((b) => [b.page.id, b]));
    expect(["a", "b", "c"].map((id) => byId[id]!.leftPct)).toEqual([0, 100 / 3, 200 / 3]);
    expect(["a", "b", "c"].map((id) => byId[id]!.cascadeDepth)).toEqual([0, 1, 2]);
  });

  it("three overlapping events with spread-out tops → cascade depth 0/1/2", () => {
    const pages = [
      makePage({
        id: "a",
        scheduledEnd: "2026-03-15T13:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "A",
      }),
      makePage({
        id: "b",
        scheduledEnd: "2026-03-15T13:00:00",
        scheduledStart: "2026-03-15T10:15:00",
        title: "B",
      }),
      makePage({
        id: "c",
        scheduledEnd: "2026-03-15T13:00:00",
        scheduledStart: "2026-03-15T11:30:00",
        title: "C",
      }),
    ];
    const blocks = buildDayBlocks(pages, day);
    const a = blocks.find((x) => x.page.id === "a")!;
    const b = blocks.find((x) => x.page.id === "b")!;
    const c = blocks.find((x) => x.page.id === "c")!;
    expect(a.leftPct).toBe(0);
    expect(a.widthPct).toBe(100);
    expect(b.leftPct).toBe(CASCADE_OFFSET_PCT);
    expect(b.widthPct).toBe(100 - CASCADE_OFFSET_PCT);
    expect(c.leftPct).toBe(2 * CASCADE_OFFSET_PCT);
    expect(c.widthPct).toBe(100 - 2 * CASCADE_OFFSET_PCT);
  });

  it("very deep pile of close-top events → one slot shared six ways, folded later by width", () => {
    const pages = Array.from({ length: 6 }, (_, i) =>
      makePage({
        id: `p${i}`,
        scheduledEnd: "2026-03-15T11:00:00",
        scheduledStart: `2026-03-15T09:${String(i * 5).padStart(2, "0")}:00`,
        title: `P${i}`,
      })
    );
    const blocks = buildDayBlocks(pages, day);
    const byId = Object.fromEntries(blocks.map((b) => [b.page.id, b]));
    for (let i = 0; i < 6; i++) {
      expect(byId[`p${i}`]!.leftPct).toBeCloseTo((i * 100) / 6);
      expect(byId[`p${i}`]!.widthPct).toBeCloseTo(100 / 6);
      expect(byId[`p${i}`]!.cascadeDepth).toBe(i);
    }
  });

  it("cascade has no depth cap: each page indents one step past what's running", () => {
    const pages = Array.from({ length: 5 }, (_, i) =>
      makePage({
        id: `p${i}`,
        scheduledEnd: "2026-03-15T20:00:00",
        scheduledStart: `2026-03-15T${String(9 + i).padStart(2, "0")}:00:00`,
        title: `P${i}`,
      })
    );
    const blocks = buildDayBlocks(pages, day);
    const byId = Object.fromEntries(blocks.map((b) => [b.page.id, b]));
    expect(byId["p0"]!.leftPct).toBe(0);
    expect(byId["p1"]!.leftPct).toBe(CASCADE_OFFSET_PCT);
    expect(byId["p2"]!.leftPct).toBe(2 * CASCADE_OFFSET_PCT);
    expect(byId["p3"]!.leftPct).toBe(3 * CASCADE_OFFSET_PCT);
    expect(byId["p4"]!.leftPct).toBe(4 * CASCADE_OFFSET_PCT);
    expect(byId["p4"]!.cascadeDepth).toBe(4);
  });

  it("mixed cluster: close-top pair splits, unrelated events still cascade", () => {
    const pages = [
      makePage({
        id: "e0",
        scheduledEnd: "2026-03-15T15:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "E0",
      }),
      makePage({
        id: "e1",
        scheduledEnd: "2026-03-15T15:00:00",
        scheduledStart: "2026-03-15T09:15:00",
        title: "E1",
      }),
      makePage({
        id: "e2",
        scheduledEnd: "2026-03-15T15:00:00",
        scheduledStart: "2026-03-15T11:00:00",
        title: "E2",
      }),
      makePage({
        id: "e3",
        scheduledEnd: "2026-03-15T15:00:00",
        scheduledStart: "2026-03-15T12:30:00",
        title: "E3",
      }),
      makePage({
        id: "e4",
        scheduledEnd: "2026-03-15T15:00:00",
        scheduledStart: "2026-03-15T14:00:00",
        title: "E4",
      }),
    ];
    const byId = Object.fromEntries(buildDayBlocks(pages, day).map((b) => [b.page.id, b]));
    expect(byId["e0"]!.widthPct).toBe(50);
    expect(byId["e1"]!.widthPct).toBe(50);
    expect(new Set([byId["e0"]!.leftPct, byId["e1"]!.leftPct])).toEqual(new Set([0, 50]));
    for (const id of ["e2", "e3", "e4"]) {
      expect(byId[id]!.widthPct).toBeGreaterThanOrEqual(100 - 60);
    }
  });

  it("containment (host fully contains guest) → guest cascades on top of host", () => {
    const pages = [
      makePage({
        id: "host",
        scheduledEnd: "2026-03-15T11:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "Host",
      }),
      makePage({
        id: "guest",
        scheduledEnd: "2026-03-15T10:30:00",
        scheduledStart: "2026-03-15T10:00:00",
        title: "Guest",
      }),
    ];
    const blocks = buildDayBlocks(pages, day);
    expect(blocks).toHaveLength(2);
    const host = blocks.find((b) => b.page.id === "host")!;
    const guest = blocks.find((b) => b.page.id === "guest")!;
    expect(host.leftPct).toBe(0);
    expect(host.widthPct).toBe(100);
    expect(guest.leftPct).toBe(CASCADE_OFFSET_PCT);
    expect(guest.widthPct).toBe(100 - CASCADE_OFFSET_PCT);
    expect(host.top).toBe(9 * HOUR_HEIGHT);
    expect(host.height).toBe(2 * HOUR_HEIGHT);
    expect(guest.top).toBe(10 * HOUR_HEIGHT);
    expect(guest.height).toBe(0.5 * HOUR_HEIGHT);
    expect(blocks.indexOf(host)).toBeLessThan(blocks.indexOf(guest));
  });

  it("identical range → split (same tops always collide), order independent of input order", () => {
    const pagesA = [
      makePage({
        id: "aaa",
        scheduledEnd: "2026-03-15T10:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "A",
      }),
      makePage({
        id: "bbb",
        scheduledEnd: "2026-03-15T10:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "B",
      }),
    ];
    const first = buildDayBlocks(pagesA, day);
    const second = buildDayBlocks([...pagesA].reverse(), day);
    const pickIds = (blocks: ReturnType<typeof buildDayBlocks>) =>
      blocks.slice().map((b) => b.page.id);
    expect(pickIds(first)).toEqual(["aaa", "bbb"]);
    expect(pickIds(second)).toEqual(["aaa", "bbb"]);
    first.forEach((b) => expect(b.widthPct).toBe(50));
  });

  it("identical range → each event keeps its side when one is replaced by a done clone", () => {
    const standup = makePage({
      id: "a1",
      scheduledEnd: "2026-03-15T10:00:00",
      scheduledStart: "2026-03-15T09:00:00",
      title: "Standup",
    });
    const review = makePage({
      id: "b2",
      scheduledEnd: "2026-03-15T10:00:00",
      scheduledStart: "2026-03-15T09:00:00",
      title: "Design review",
    });
    const leftOf = (blocks: ReturnType<typeof buildDayBlocks>, title: string) =>
      blocks.find((b) => b.page.title === title)!.leftPct;

    const before = buildDayBlocks([standup, review], day);
    // Completing swaps the page for a clone with a fresh uuid.
    const after = buildDayBlocks([{ ...standup, id: "z9", status: "done" }, review], day);

    expect(leftOf(after, "Standup")).toBe(leftOf(before, "Standup"));
    expect(leftOf(after, "Design review")).toBe(leftOf(before, "Design review"));
  });

  it("identical range → a real page goes ahead of its series' occurrence, whatever their ids", () => {
    const occurrence = {
      ...makePage({
        id: "ffff-series",
        isRecurring: true,
        scheduledEnd: "2026-03-15T09:30:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "Standup",
      }),
      originalDate: "2026-03-15",
    } as PageSummary;
    const moved = makePage({
      id: "0000-moved",
      scheduledEnd: "2026-03-15T09:30:00",
      scheduledStart: "2026-03-15T09:00:00",
      title: "Standup",
    });
    const sideOf = (blocks: ReturnType<typeof buildDayBlocks>) =>
      blocks.map((b) => ("originalDate" in b.page ? "occurrence" : "real"));

    expect(sideOf(buildDayBlocks([occurrence, moved], day))).toEqual(["real", "occurrence"]);
    expect(sideOf(buildDayBlocks([moved, occurrence], day))).toEqual(["real", "occurrence"]);
    const withMovedIdLater = { ...moved, id: "zzzz-moved" };
    expect(sideOf(buildDayBlocks([occurrence, withMovedIdLater], day))).toEqual([
      "real",
      "occurrence",
    ]);
  });

  it("long host + chips: header-overlapping chip splits 50/50, body chips cascade", () => {
    const pages = [
      makePage({
        id: "host",
        scheduledEnd: "2026-03-15T14:00:00",
        scheduledStart: "2026-03-15T12:00:00",
        title: "Sunday meal prep",
      }),
      makePage({ id: "c1", scheduledStart: "2026-03-15T12:30:00", title: "Start rice" }),
      makePage({ id: "c2", scheduledStart: "2026-03-15T13:00:00", title: "Preheat oven" }),
      makePage({ id: "c3", scheduledStart: "2026-03-15T13:30:00", title: "Pack lunch" }),
    ];
    const byId = Object.fromEntries(buildDayBlocks(pages, day).map((b) => [b.page.id, b]));
    expect(byId["host"]!.leftPct).toBe(0);
    expect(byId["host"]!.widthPct).toBe(50);
    expect(byId["c1"]!.leftPct).toBe(50);
    expect(byId["c1"]!.widthPct).toBe(50);
    for (const id of ["c2", "c3"]) {
      expect(byId[id]!.leftPct).toBe(CASCADE_OFFSET_PCT);
      expect(byId[id]!.widthPct).toBe(100 - CASCADE_OFFSET_PCT);
      expect(byId[id]!.isCompact).toBe(true);
    }
  });

  it("non-overlapping earlier event stays full width regardless of later pile", () => {
    const pages = [
      makePage({
        id: "solo",
        scheduledEnd: "2026-03-15T10:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "Solo",
      }),
      makePage({
        id: "p1",
        scheduledEnd: "2026-03-15T12:00:00",
        scheduledStart: "2026-03-15T11:00:00",
        title: "P1",
      }),
      makePage({
        id: "p2",
        scheduledEnd: "2026-03-15T12:00:00",
        scheduledStart: "2026-03-15T11:15:00",
        title: "P2",
      }),
      makePage({
        id: "p3",
        scheduledEnd: "2026-03-15T12:00:00",
        scheduledStart: "2026-03-15T11:30:00",
        title: "P3",
      }),
    ];
    const byId = Object.fromEntries(buildDayBlocks(pages, day).map((b) => [b.page.id, b]));
    expect(byId["solo"]!.leftPct).toBe(0);
    expect(byId["solo"]!.widthPct).toBe(100);
    expect(["p1", "p2", "p3"].map((id) => byId[id]!.leftPct)).toEqual([0, 100 / 3, 200 / 3]);
  });

  it("third event doesn't fall back to col 0 when col 1 is still alive (cascade visibility)", () => {
    // Column 0 is free when C starts, but B in column 1 is still live. C must not reuse column 0,
    // or B's cascade would cover it.
    const pages = [
      makePage({
        id: "a",
        scheduledEnd: "2026-03-15T10:30:00",
        scheduledStart: "2026-03-15T08:30:00",
        title: "A",
      }),
      makePage({
        id: "b",
        scheduledEnd: "2026-03-15T12:30:00",
        scheduledStart: "2026-03-15T09:30:00",
        title: "B",
      }),
      makePage({
        id: "c",
        scheduledEnd: "2026-03-15T12:00:00",
        scheduledStart: "2026-03-15T11:00:00",
        title: "C",
      }),
    ];
    const byId = Object.fromEntries(buildDayBlocks(pages, day).map((bb) => [bb.page.id, bb]));
    expect(byId["a"]!.leftPct).toBe(0);
    expect(byId["b"]!.leftPct).toBe(CASCADE_OFFSET_PCT);
    expect(byId["c"]!.leftPct).toBe(2 * CASCADE_OFFSET_PCT);
  });

  it("no-end event → isCompact=true, height=COMPACT_BLOCK_HEIGHT", () => {
    const pages = [makePage({ scheduledStart: "2026-03-15T10:00:00", title: "Quick" })];
    const blocks = buildDayBlocks(pages, day);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.isCompact).toBe(true);
    expect(blocks[0]!.height).toBe(COMPACT_BLOCK_HEIGHT);
  });

  it("sub-15-min event → isCompact=true", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-15T10:10:00",
        scheduledStart: "2026-03-15T10:00:00",
        title: "Brief",
      }),
    ];
    const blocks = buildDayBlocks(pages, day);
    expect(blocks[0]!.isCompact).toBe(true);
    expect(blocks[0]!.height).toBe(COMPACT_BLOCK_HEIGHT);
  });

  it("20-min event rounds up to 30-min visual height", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-15T10:20:00",
        scheduledStart: "2026-03-15T10:00:00",
        title: "20m",
      }),
    ];
    const blocks = buildDayBlocks(pages, day);
    expect(blocks[0]!.height).toBe((30 / 60) * HOUR_HEIGHT);
  });

  it("40-min event rounds up to 45-min visual height", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-15T10:40:00",
        scheduledStart: "2026-03-15T10:00:00",
        title: "40m",
      }),
    ];
    const blocks = buildDayBlocks(pages, day);
    expect(blocks[0]!.height).toBe((45 / 60) * HOUR_HEIGHT);
  });

  it("excludes all-day events", () => {
    const pages = [
      makePage({ scheduledStart: "2026-03-15", title: "All-day" }),
      makePage({
        scheduledEnd: "2026-03-15T10:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "Timed",
      }),
    ];
    const blocks = buildDayBlocks(pages, day);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.page.title).toBe("Timed");
  });

  it("multi-day timed event renders as one segment per day (Mon → Thu = 4 segments)", () => {
    const pages = [
      makePage({
        id: "trip",
        scheduledEnd: "2026-03-18T17:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "Conference",
      }),
    ];
    const sun = buildDayBlocks(pages, new Date(2026, 2, 15));
    expect(sun).toHaveLength(1);
    expect(sun[0]!.top).toBe(9 * HOUR_HEIGHT);
    expect(sun[0]!.isContinuationAfter).toBe(true);
    expect(sun[0]!.isContinuationBefore).toBeUndefined();

    const mon = buildDayBlocks(pages, new Date(2026, 2, 16));
    expect(mon).toHaveLength(1);
    expect(mon[0]!.top).toBe(0);
    expect(mon[0]!.isContinuationBefore).toBe(true);
    expect(mon[0]!.isContinuationAfter).toBe(true);

    const tue = buildDayBlocks(pages, new Date(2026, 2, 17));
    expect(tue).toHaveLength(1);
    expect(tue[0]!.top).toBe(0);
    expect(tue[0]!.isContinuationBefore).toBe(true);
    expect(tue[0]!.isContinuationAfter).toBe(true);

    const wed = buildDayBlocks(pages, new Date(2026, 2, 18));
    expect(wed).toHaveLength(1);
    expect(wed[0]!.top).toBe(0);
    expect(wed[0]!.height).toBe(17 * HOUR_HEIGHT);
    expect(wed[0]!.isContinuationBefore).toBe(true);
    expect(wed[0]!.isContinuationAfter).toBeUndefined();
  });

  it("multi-day timed event: present on every spanned day, absent on adjacent days", () => {
    const pages = [
      makePage({
        id: "trip",
        scheduledEnd: "2026-03-18T17:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "Trip",
      }),
    ];
    const sat = buildDayBlocks(pages, new Date(2026, 2, 14));
    const sun = buildDayBlocks(pages, new Date(2026, 2, 15));
    const mon = buildDayBlocks(pages, new Date(2026, 2, 16));
    const tue = buildDayBlocks(pages, new Date(2026, 2, 17));
    const wed = buildDayBlocks(pages, new Date(2026, 2, 18));
    const thu = buildDayBlocks(pages, new Date(2026, 2, 19));
    expect(sat).toHaveLength(0);
    expect(sun).toHaveLength(1);
    expect(mon).toHaveLength(1);
    expect(tue).toHaveLength(1);
    expect(wed).toHaveLength(1);
    expect(thu).toHaveLength(0);
  });

  it("empty input → empty array", () => {
    expect(buildDayBlocks([], day)).toEqual([]);
  });

  it("ignores pages from other days", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-16T10:00:00",
        scheduledStart: "2026-03-16T09:00:00",
        title: "Wrong day",
      }),
    ];
    expect(buildDayBlocks(pages, day)).toHaveLength(0);
  });

  it("ignores pages with no scheduledStart", () => {
    const pages = [makePage({ scheduledStart: null, title: "No schedule" })];
    expect(buildDayBlocks(pages, day)).toHaveLength(0);
  });

  it("event spanning midnight shows on both days", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-16T02:00:00",
        scheduledStart: "2026-03-15T22:00:00",
        title: "Late night",
      }),
    ];

    const blocksDay1 = buildDayBlocks(pages, day);
    expect(blocksDay1).toHaveLength(1);
    const b1 = blocksDay1[0]!;
    expect(b1.top).toBe((22 - GRID_START_HOUR) * HOUR_HEIGHT);
    expect(b1.height).toBe(GRID_HEIGHT - b1.top);
    expect(b1.isContinuationAfter).toBe(true);
    expect(b1.isContinuationBefore).toBeUndefined();

    const nextDay = new Date(2026, 2, 16);
    const blocksDay2 = buildDayBlocks(pages, nextDay);
    expect(blocksDay2).toHaveLength(1);
    const b2 = blocksDay2[0]!;
    expect(b2.top).toBe(0);
    expect(b2.isContinuationBefore).toBe(true);
    expect(b2.isContinuationAfter).toBeUndefined();
  });

  it("event ending exactly at midnight clamps to grid end", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-16T00:00:00",
        scheduledStart: "2026-03-15T16:30:00",
        title: "Evening block",
      }),
    ];

    const blocks = buildDayBlocks(pages, day);
    expect(blocks).toHaveLength(1);
    const b = blocks[0]!;
    expect(b.isContinuationAfter).toBe(true);
    expect(b.top).toBe((16.5 - GRID_START_HOUR) * HOUR_HEIGHT);
    expect(b.height).toBe(GRID_HEIGHT - b.top);
  });

  it("one-midnight event renders as split segments on both spanned days", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-16T02:45:00",
        scheduledStart: "2026-03-15T18:15:00",
        title: "Late evening",
      }),
    ];

    const day1 = buildDayBlocks(pages, day);
    expect(day1).toHaveLength(1);
    expect(day1[0]!.isContinuationAfter).toBe(true);
    expect(day1[0]!.isContinuationBefore).toBeUndefined();

    const day2 = buildDayBlocks(pages, new Date(2026, 2, 16));
    expect(day2).toHaveLength(1);
    expect(day2[0]!.isContinuationBefore).toBe(true);
    expect(day2[0]!.isContinuationAfter).toBeUndefined();
    expect(day2[0]!.top).toBe(0);
    expect(day2[0]!.height).toBe(2.75 * HOUR_HEIGHT);
  });

  it("no-end event at the end of a day is never a continuation", () => {
    const pages = [
      makePage({
        scheduledStart: "2026-03-15T23:45:00",
        title: "Point in time",
      }),
    ];
    const blocks = buildDayBlocks(pages, day);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.isContinuationAfter).toBeUndefined();
    expect(blocks[0]!.isCompact).toBe(true);
  });

  it("cross-day event does not appear on unrelated days", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-16T02:00:00",
        scheduledStart: "2026-03-15T22:00:00",
        title: "Late night",
      }),
    ];
    expect(buildDayBlocks(pages, new Date(2026, 2, 17))).toHaveLength(0);
  });

  it("cross-midnight 11pm→1am: split into 1h on day 1, 1h on day 2", () => {
    const pages = [
      makePage({
        id: "late",
        scheduledEnd: "2026-03-16T01:00:00",
        scheduledStart: "2026-03-15T23:00:00",
        title: "Late",
      }),
    ];
    const a = buildDayBlocks(pages, day);
    expect(a).toHaveLength(1);
    expect(a[0]!.isContinuationAfter).toBe(true);
    expect(a[0]!.isContinuationBefore).toBeUndefined();
    expect(a[0]!.top).toBe(23 * HOUR_HEIGHT);
    expect(a[0]!.height).toBe(HOUR_HEIGHT);

    const b = buildDayBlocks(pages, new Date(2026, 2, 16));
    expect(b).toHaveLength(1);
    expect(b[0]!.isContinuationBefore).toBe(true);
    expect(b[0]!.isContinuationAfter).toBeUndefined();
    expect(b[0]!.top).toBe(0);
    expect(b[0]!.height).toBe(HOUR_HEIGHT);
  });

  it("cross-midnight 6pm→6am: 6h on day 1, 6h on day 2", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-16T06:00:00",
        scheduledStart: "2026-03-15T18:00:00",
        title: "Long night",
      }),
    ];
    const a = buildDayBlocks(pages, day);
    expect(a[0]!.top).toBe(18 * HOUR_HEIGHT);
    expect(a[0]!.height).toBe(6 * HOUR_HEIGHT);
    expect(a[0]!.isContinuationAfter).toBe(true);

    const b = buildDayBlocks(pages, new Date(2026, 2, 16));
    expect(b[0]!.top).toBe(0);
    expect(b[0]!.height).toBe(6 * HOUR_HEIGHT);
    expect(b[0]!.isContinuationBefore).toBe(true);
  });

  it("24-hour event (1 midnight): split as 1h on day 1 + 23h on day 2", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-16T23:00:00",
        scheduledStart: "2026-03-15T23:00:00",
        title: "Day-long",
      }),
    ];
    const sun = buildDayBlocks(pages, day);
    expect(sun).toHaveLength(1);
    expect(sun[0]!.isContinuationAfter).toBe(true);
    expect(sun[0]!.top).toBe(23 * HOUR_HEIGHT);
    const mon = buildDayBlocks(pages, new Date(2026, 2, 16));
    expect(mon).toHaveLength(1);
    expect(mon[0]!.isContinuationBefore).toBe(true);
    expect(mon[0]!.top).toBe(0);
    expect(mon[0]!.height).toBe(23 * HOUR_HEIGHT);
  });

  it("cross-day event with same-day overlap cascades when tops are far apart", () => {
    const pages = [
      makePage({
        scheduledEnd: "2026-03-16T10:00:00",
        scheduledStart: "2026-03-15T22:00:00",
        title: "Overnight",
      }),
      makePage({
        scheduledEnd: "2026-03-16T09:00:00",
        scheduledStart: "2026-03-16T08:00:00",
        title: "Morning",
      }),
    ];
    const nextDay = new Date(2026, 2, 16);
    const blocks = buildDayBlocks(pages, nextDay);
    expect(blocks).toHaveLength(2);
    const overnight = blocks.find((b) => b.page.title === "Overnight")!;
    const morning = blocks.find((b) => b.page.title === "Morning")!;
    expect(overnight.leftPct).toBe(0);
    expect(morning.leftPct).toBe(CASCADE_OFFSET_PCT);
  });

  it("clipping invariant: every block stays inside its column (leftPct + widthPct ≤ 100)", () => {
    const pages = [
      makePage({
        id: "host",
        scheduledEnd: "2026-03-15T18:00:00",
        scheduledStart: "2026-03-15T09:00:00",
        title: "Host",
      }),
      makePage({
        id: "g1",
        scheduledEnd: "2026-03-15T13:00:00",
        scheduledStart: "2026-03-15T10:00:00",
        title: "G1",
      }),
      makePage({
        id: "g2",
        scheduledEnd: "2026-03-15T13:00:00",
        scheduledStart: "2026-03-15T11:00:00",
        title: "G2",
      }),
      makePage({
        id: "g3",
        scheduledEnd: "2026-03-15T13:00:00",
        scheduledStart: "2026-03-15T12:00:00",
        title: "G3",
      }),
      makePage({ id: "p1", scheduledStart: "2026-03-15T14:00:00", title: "P1" }),
      makePage({ id: "p2", scheduledStart: "2026-03-15T14:00:00", title: "P2" }),
      makePage({ id: "p3", scheduledStart: "2026-03-15T14:00:00", title: "P3" }),
    ];
    const blocks = buildDayBlocks(pages, day);
    for (const b of blocks) {
      expect(b.leftPct).toBeGreaterThanOrEqual(0);
      expect(b.widthPct).toBeGreaterThanOrEqual(0);
      expect(b.leftPct + b.widthPct).toBeLessThanOrEqual(100);
    }
  });
});

describe("remapBlocksForCollapse", () => {
  const config = { bottomCollapsed: true, bottomHour: 22, topCollapsed: true, topHour: 6 };
  const g = buildCollapseGeometry(config, 64);

  function block(top: number, height: number, id: string) {
    return {
      cascadeDepth: 0,
      endDate: new Date(),
      height,
      isCompact: true,
      leftPct: 0,
      page: makePage({ id }),
      startDate: new Date(),
      top,
      widthPct: 100,
    };
  }

  it("blocks fully in top collapsed range → topCollapsed", () => {
    const r = remapBlocksForCollapse([block(0, 64, "a"), block(64 * 4, 64, "b")], g);
    expect(idsOf(r.topCollapsed)).toEqual(["a", "b"]);
    expect(r.visible).toHaveLength(0);
  });

  it("blocks fully in bottom collapsed range → bottomCollapsed", () => {
    const r = remapBlocksForCollapse([block(64 * 22, 64, "x"), block(64 * 23, 64, "y")], g);
    expect(idsOf(r.bottomCollapsed)).toEqual(["x", "y"]);
    expect(r.visible).toHaveLength(0);
  });

  it("blocks in middle range → remapped via geometry, stay visible", () => {
    const r = remapBlocksForCollapse([block(64 * 9, 64, "m")], g);
    expect(r.visible).toHaveLength(1);
    expect(r.visible[0]!.top).toBe(g.middleStart + (9 - 6) * 64);
    expect(r.visible[0]!.height).toBe(64);
  });
});

describe("remapBlocksForCollapse — boundary cases", () => {
  const config = { bottomCollapsed: true, bottomHour: 22, topCollapsed: true, topHour: 6 };
  const g = buildCollapseGeometry(config, 64);

  function block(top: number, height: number, id: string) {
    return {
      cascadeDepth: 0,
      endDate: new Date(),
      height,
      isCompact: true,
      leftPct: 0,
      page: makePage({ id }),
      startDate: new Date(),
      top,
      widthPct: 100,
    };
  }

  it("block straddling top boundary clamps top to just past the band's pill", () => {
    const expectedTop = g.topBandHeight - collapsedBandInnerOffset(g.topBandHeight) + 1;
    const r = remapBlocksForCollapse([block(64 * 5, 64 * 4, "boundary")], g);
    expect(r.visible).toHaveLength(1);
    expect(idsOf(r.topCollapsed)).toEqual([]);
    const v = r.visible[0]!;
    expect(v.top).toBe(expectedTop);
    expect(v.top + v.height).toBeCloseTo(g.middleStart + 3 * 64, 5);
  });

  it("multiple top-straddling blocks share the same visual top", () => {
    const expectedTop = g.topBandHeight - collapsedBandInnerOffset(g.topBandHeight) + 1;
    const r = remapBlocksForCollapse(
      [
        block(64 * 5, 64 * 3, "a"),
        block(64 * 5.25, 64, "b"),
        block(64 * 5.5, 64, "c"),
        block(64 * 5.75, 64, "d"),
      ],
      g
    );
    expect(r.visible).toHaveLength(4);
    for (const v of r.visible) {
      expect(v.top).toBe(expectedTop);
    }
  });

  it("block straddling bottom boundary clamps bottom to just past the band's pill", () => {
    const expectedBottom = g.middleEnd + collapsedBandInnerOffset(g.bottomBandHeight) - 1;
    const r = remapBlocksForCollapse([block(64 * 21, 64 * 3, "late")], g);
    expect(r.visible).toHaveLength(1);
    expect(idsOf(r.bottomCollapsed)).toEqual([]);
    const v = r.visible[0]!;
    expect(v.top).toBe(g.middleStart + 15 * 64);
    expect(v.top + v.height).toBe(expectedBottom);
  });

  it("block straddling bottom boundary stays visible", () => {
    const r = remapBlocksForCollapse([block(64 * 21, 64 * 2, "evening")], g);
    expect(r.visible).toHaveLength(1);
    expect(idsOf(r.bottomCollapsed)).toEqual([]);
    expect(r.visible[0]!.top).toBe(g.middleStart + 15 * 64);
  });

  it("block ending exactly at topHour boundary → top-collapsed", () => {
    const r = remapBlocksForCollapse([block(64 * 4, 64 * 2, "early")], g);
    expect(idsOf(r.topCollapsed)).toEqual(["early"]);
    expect(r.visible).toHaveLength(0);
  });

  it("block starting exactly at bottomHour → bottom-collapsed", () => {
    const r = remapBlocksForCollapse([block(64 * 22, 64 * 2, "late")], g);
    expect(idsOf(r.bottomCollapsed)).toEqual(["late"]);
    expect(r.visible).toHaveLength(0);
  });

  it("when no bands collapsed, every block stays visible", () => {
    const noCollapse = buildCollapseGeometry(
      { bottomCollapsed: false, bottomHour: 22, topCollapsed: false, topHour: 6 },
      64
    );
    const r = remapBlocksForCollapse(
      [block(64 * 2, 64, "early"), block(64 * 23, 64, "late")],
      noCollapse
    );
    expect(idsOf(r.topCollapsed)).toEqual([]);
    expect(idsOf(r.bottomCollapsed)).toEqual([]);
    expect(r.visible).toHaveLength(2);
  });

  it("multiple blocks in collapsed band aggregate in source order", () => {
    const r = remapBlocksForCollapse(
      [block(0, 32, "first"), block(32, 32, "second"), block(64, 32, "third")],
      g
    );
    expect(idsOf(r.topCollapsed)).toEqual(["first", "second", "third"]);
  });

  it("tags top-straddling blocks with straddlesTopBand", () => {
    const r = remapBlocksForCollapse([block(64 * 5, 64 * 4, "boundary")], g);
    expect(r.visible[0]!.straddlesTopBand).toBe(true);
    expect(r.visible[0]!.straddlesBottomBand).toBeUndefined();
  });

  it("tags bottom-straddling blocks with straddlesBottomBand", () => {
    const r = remapBlocksForCollapse([block(64 * 21, 64 * 3, "late")], g);
    expect(r.visible[0]!.straddlesBottomBand).toBe(true);
    expect(r.visible[0]!.straddlesTopBand).toBeUndefined();
  });

  it("a 24h continuation segment straddles both bands", () => {
    const r = remapBlocksForCollapse([block(0, 64 * 24, "all-day-timed")], g);
    expect(r.visible).toHaveLength(1);
    expect(r.visible[0]!.straddlesTopBand).toBe(true);
    expect(r.visible[0]!.straddlesBottomBand).toBe(true);
  });

  it("blocks fully in middle range have no straddle flags", () => {
    const r = remapBlocksForCollapse([block(64 * 9, 64, "middle")], g);
    expect(r.visible[0]!.straddlesTopBand).toBeUndefined();
    expect(r.visible[0]!.straddlesBottomBand).toBeUndefined();
  });
});

describe("block treatment across the calendar text-size ladder", () => {
  const TEXT_SIZE_RUNGS = [10, 12, 14, 16, 18, 20, 22, 24, 28];
  const DENSITIES = CALENDAR_DENSITY_STEPS;
  const day = new Date(2026, 2, 15);

  function at(minutes: number): string {
    const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
    const mm = String(minutes % 60).padStart(2, "0");
    return `2026-03-15T${hh}:${mm}:00`;
  }

  function layOut(
    density: CalendarDensity,
    textSize: number,
    pages: ReturnType<typeof makePage>[]
  ) {
    const metrics = computeCalendarMetrics(density, textSize / 14);
    const geometry = buildCollapseGeometry(DEFAULT_COLLAPSE_CONFIG, metrics.hourHeight);
    const { visible } = remapBlocksForCollapse(buildDayBlocks(pages, day, metrics), geometry);
    return { blocks: visible, metrics };
  }

  function treatment(density: CalendarDensity, textSize: number, start: number, minutes: number) {
    const page = makePage({ scheduledEnd: at(start + minutes), scheduledStart: at(start) });
    const { blocks, metrics } = layOut(density, textSize, [page]);
    const b = blocks[0]!;
    return {
      isCompact: b.isCompact,
      timeRow: !fallsShortOf(b.height, metrics.timeRowMinHeight),
      twoLineTitle: !fallsShortOf(b.height, metrics.twoLineTitleMinHeight),
    };
  }

  // Thousands of layouts: about a second alone, and past vitest's five-second default when it
  // shares the machine with the verify gate. The length says nothing about correctness.
  it("gives every block the treatment it has at the default text size", { timeout: 30_000 }, () => {
    for (const density of DENSITIES) {
      for (let start = 7 * 60; start < 21 * 60; start += 15) {
        for (const minutes of [15, 30, 45, 60, 75, 90]) {
          const expected = treatment(density, 14, start, minutes);
          for (const size of TEXT_SIZE_RUNGS) {
            expect(
              treatment(density, size, start, minutes),
              `${density} ${size}px ${at(start)}+${minutes}`
            ).toEqual(expected);
          }
        }
      }
    }
  });

  it("cascades or splits overlapping blocks the same way at every text size", () => {
    for (const density of DENSITIES) {
      for (const gap of [0, 15, 30, 45, 60, 75]) {
        for (const guestMinutes of [15, 90]) {
          const pages = [
            makePage({ id: "host", scheduledEnd: at(12 * 60), scheduledStart: at(9 * 60) }),
            makePage({
              id: "guest",
              scheduledEnd: at(9 * 60 + gap + guestMinutes),
              scheduledStart: at(9 * 60 + gap),
            }),
          ];
          const columns = (size: number) =>
            layOut(density, size, pages).blocks.map((b) => [b.page.id, b.leftPct, b.widthPct]);
          const expected = columns(14);
          for (const size of TEXT_SIZE_RUNGS) {
            expect(columns(size), `${density} ${size}px gap ${gap}`).toEqual(expected);
          }
        }
      }
    }
  });
});

describe("the shortest block", () => {
  const day = new Date(2026, 2, 15);
  const compact = computeCalendarMetrics(40);

  it("draws an item with no end time as tall as a quarter hour at the densest step", () => {
    const densest = computeCalendarMetrics(CALENDAR_DENSITY_STEPS[0]);
    const [b] = buildDayBlocks([makePage({ scheduledStart: "2026-03-15T09:00:00" })], day, densest);
    expect(b!.height).toBe(densest.hourHeight / 4);
    expect(b!.isCompact).toBe(true);
  });

  it("leaves an item with no end time full width above the event that follows it", () => {
    const pages = [
      makePage({ id: "reminder", scheduledStart: "2026-03-15T09:00:00" }),
      makePage({
        id: "call",
        scheduledEnd: "2026-03-15T09:30:00",
        scheduledStart: "2026-03-15T09:15:00",
      }),
    ];
    const blocks = buildDayBlocks(pages, day, compact);
    const reminder = blocks.find((b) => b.page.id === "reminder")!;
    const call = blocks.find((b) => b.page.id === "call")!;
    expect(reminder.top + reminder.height).toBe(call.top);
    expect(reminder.widthPct).toBe(call.widthPct);
  });

  it("keeps an item starting in the day's last minutes on the grid", () => {
    const [b] = buildDayBlocks([makePage({ scheduledStart: "2026-03-15T23:55:00" })], day, compact);
    expect(b!.top + b!.height).toBe(compact.hourHeight * 24);
  });

  it("grows a block squeezed against the evening band away from the band", () => {
    const geometry = buildCollapseGeometry(DEFAULT_COLLAPSE_CONFIG, compact.hourHeight);
    const start = `2026-03-15T${String(DEFAULT_COLLAPSE_CONFIG.bottomHour - 1)}:55:00`;
    const end = `2026-03-15T${String(DEFAULT_COLLAPSE_CONFIG.bottomHour + 1)}:00:00`;
    const blocks = buildDayBlocks(
      [makePage({ scheduledEnd: end, scheduledStart: start })],
      day,
      compact
    );
    const [b] = remapBlocksForCollapse(blocks, geometry, compact.compactBlockHeight).visible;
    expect(b!.straddlesBottomBand).toBe(true);
    expect(b!.height).toBeGreaterThanOrEqual(compact.compactBlockHeight);
    expect(b!.top + b!.height).toBe(
      geometry.middleEnd + collapsedBandInnerOffset(geometry.bottomBandHeight) - 1
    );
  });
});

describe("timedPagesInRange", () => {
  it("keeps the timed pages touching the range and nothing else", () => {
    const pages = [
      makePage({ id: "inside", scheduledStart: "2026-03-16T09:00:00" }),
      makePage({
        id: "spans-in",
        scheduledEnd: "2026-03-15T01:00:00",
        scheduledStart: "2026-03-14T23:00:00",
      }),
      makePage({ id: "before", scheduledStart: "2026-03-14T09:00:00" }),
      makePage({ id: "after", scheduledStart: "2026-03-22T09:00:00" }),
      makePage({ id: "all-day", scheduledStart: "2026-03-16" }),
      makePage({ id: "unscheduled" }),
    ];
    const ids = timedPagesInRange(pages, new Date(2026, 2, 15), new Date(2026, 2, 22)).map(
      (p) => p.id
    );
    expect(ids).toEqual(["inside", "spans-in"]);
  });
});

describe("timedPagesByDay", () => {
  it("puts each page on every day timedPagesInRange would", () => {
    const pages = [
      makePage({ scheduledEnd: "2026-03-02T10:00:00", scheduledStart: "2026-03-02T09:00:00" }),
      makePage({ scheduledEnd: "2026-03-04T01:00:00", scheduledStart: "2026-03-03T23:00:00" }),
      makePage({ scheduledStart: "2026-03-05T12:00:00" }),
      makePage({ scheduledStart: "2026-03-06" }),
      makePage({ scheduledStart: null }),
      makePage({ scheduledStart: "2026-05-01T09:00:00" }),
      makePage({ scheduledEnd: "2026-03-01T23:30:00", scheduledStart: "2026-03-01T22:00:00" }),
      makePage({ scheduledEnd: "2026-03-02T00:30:00", scheduledStart: "2026-03-01T23:00:00" }),
    ];
    const days = [2, 3, 4, 5, 6].map((d) => new Date(2026, 2, d));
    const byDay = timedPagesByDay(pages, days);
    days.forEach((day, i) => {
      const end = new Date(2026, 2, day.getDate() + 1);
      expect(byDay[i]).toEqual(timedPagesInRange(pages, day, end));
    });
    expect(byDay.map((d) => d.length)).toEqual([2, 1, 1, 1, 0]);
  });
  it("puts a page starting at midnight with no end on its own day, and only there", () => {
    const midnight = makePage({ scheduledStart: "2026-03-04T00:00:00" });
    const days = [3, 4, 5].map((d) => new Date(2026, 2, d));
    expect(timedPagesByDay([midnight], days)).toEqual([[], [midnight], []]);
    expect(timedPagesInRange([midnight], days[1]!, days[2]!)).toEqual([midnight]);
    expect(timedPagesInRange([midnight], days[0]!, days[1]!)).toEqual([]);
  });
});

describe("a page whose zone can't be resolved", () => {
  it("is left off the calendar and reported once, with its id and zone", () => {
    const reports: Array<{ cause: unknown; pageId: string; zone: string | null }> = [];
    setUnplaceablePageReporter((pageId, zone, cause) => reports.push({ cause, pageId, zone }));
    const day = new Date(2026, 2, 15);
    const unknown = makePage({
      detachIsReversible: false,
      id: "unknown-zone",
      scheduledStart: "2026-03-15T09:00:00",
      scheduleLocked: true,
      timezone: "Mars/Olympus_Mons",
    });
    const native = makePage({ id: "native", scheduledStart: "2026-03-15T10:00:00" });

    const blocks = buildDayBlocks([unknown, native], day);
    timedPagesByDay([unknown, native], [day]);
    warmBlockInstants([unknown]);

    expect(blocks.map((b) => b.page.id)).toEqual(["native"]);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ pageId: "unknown-zone", zone: "Mars/Olympus_Mons" });
    expect(reports[0]!.cause).toBeInstanceOf(RangeError);
    setUnplaceablePageReporter(() => {});
  });
});

describe("uncoveredHeight", () => {
  const block = (top: number, height: number, leftPct = 0, widthPct = 100): CalendarBlock => ({
    cascadeDepth: 0,
    endDate: new Date(2026, 2, 15, 10),
    height,
    isCompact: false,
    leftPct,
    page: makePage({ id: `${top}-${leftPct}` }),
    startDate: new Date(2026, 2, 15, 9),
    top,
    widthPct,
  });

  it("ends where the first block drawn over it starts", () => {
    const host = block(100, 88);
    expect(uncoveredHeight(host, [host, block(144, 22, 12, 88), block(160, 22, 12, 88)])).toBe(44);
  });

  it("is the whole block when others only touch it, sit beside it or started before it", () => {
    const host = block(100, 88, 50, 50);
    const above = block(60, 88);
    const beside = block(120, 40, 0, 50);
    const after = block(188, 40, 50, 50);
    expect(uncoveredHeight(host, [above, host, beside, after])).toBe(88);
  });
});
