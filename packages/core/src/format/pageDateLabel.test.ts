import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DatedRow } from "./pageDateLabel";
import {
  formatComesBack,
  formatCompactTime,
  formatDateDone,
  formatLongDate,
  formatNowUntil,
  formatPageDate,
  isDueSoon,
  nextDueTodayId,
  nowUntil,
  rowDateTone,
} from "./pageDateLabel";

// Local wall-clock times throughout, so the suite reads the same in any zone it runs in.
const NOW = new Date(2026, 5, 15, 12, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("formatCompactTime", () => {
  it("always shows minutes and a single-letter period", () => {
    expect(formatCompactTime(new Date(2026, 5, 15, 14, 0))).toBe("2:00pm");
    expect(formatCompactTime(new Date(2026, 5, 15, 14, 30))).toBe("2:30pm");
    expect(formatCompactTime(new Date(2026, 5, 15, 10, 0))).toBe("10:00am");
    expect(formatCompactTime(new Date(2026, 5, 15, 12, 15))).toBe("12:15pm");
  });

  it("renders midnight as 12a", () => {
    expect(formatCompactTime(new Date(2026, 5, 15, 0, 5))).toBe("12:05am");
  });
});

describe("formatLongDate", () => {
  it("spells out weekday and month", () => {
    expect(formatLongDate(new Date(2026, 5, 15, 12, 0))).toBe("Monday, June 15, 2026");
  });
});

describe("isDueSoon", () => {
  it("covers the next three days but not the past or beyond", () => {
    expect(isDueSoon("2026-06-16")).toBe(true);
    expect(isDueSoon("2026-06-18")).toBe(true);
    expect(isDueSoon("2026-06-19")).toBe(false);
    expect(isDueSoon("2026-06-14")).toBe(false);
  });

  it("counts an all-day date today from the first minute of the day to the last", () => {
    expect(isDueSoon("2026-06-15", new Date(2026, 5, 15, 0, 1))).toBe(true);
    expect(isDueSoon("2026-06-15", new Date(2026, 5, 15, 23, 59))).toBe(true);
  });

  it("stops counting a timed schedule once its time has passed", () => {
    expect(isDueSoon("2026-06-15T09:00:00")).toBe(false);
    expect(isDueSoon("2026-06-15T14:00:00")).toBe(true);
  });
});

describe("a list row's date tone", () => {
  const row = (id: string, start: string, isDone = false, end?: string): DatedRow => ({
    end,
    id,
    isDone,
    start,
  });
  const tones = (rows: DatedRow[]) => {
    const nextId = nextDueTodayId(rows, NOW);
    return Object.fromEntries(
      rows.map((r) => [r.id, rowDateTone(r.start, r.end, r.isDone, r.id === nextId, NOW)])
    );
  };

  it("reds an earlier day, ambers only the next page today and greys the rest", () => {
    expect(
      tones([
        row("earlier day", "2026-06-14T16:00:00"),
        row("past today", "2026-06-15T09:00:00"),
        row("later today", "2026-06-15T17:00:00"),
        row("next today", "2026-06-15T13:00:00"),
        row("all-day today", "2026-06-15"),
        row("tomorrow", "2026-06-16"),
      ])
    ).toEqual({
      "all-day today": "quiet",
      "earlier day": "overdue",
      "later today": "quiet",
      "next today": "next",
      "past today": "quiet",
      tomorrow: "quiet",
    });
  });

  it("ambers an all-day page today once no timed page is left ahead", () => {
    expect(
      tones([
        row("past today", "2026-06-15T09:00:00"),
        row("done later", "2026-06-15T17:00:00", true),
        row("all-day today", "2026-06-15"),
        row("second all-day", "2026-06-15"),
      ])
    ).toEqual({
      "all-day today": "next",
      "done later": "quiet",
      "past today": "quiet",
      "second all-day": "quiet",
    });
  });

  it("keeps a completed page's date grey, even from an earlier day", () => {
    expect(tones([row("done earlier", "2026-06-10", true)])).toEqual({ "done earlier": "quiet" });
  });

  it("marks the page on now, and ambers the next one after it rather than it", () => {
    expect(
      tones([
        row("on now", "2026-06-15T11:30:00", false, "2026-06-15T13:00:00"),
        row("starts now", "2026-06-15T12:00:00", false, "2026-06-15T12:30:00"),
        row("next today", "2026-06-15T13:00:00"),
        row("done on now", "2026-06-15T11:00:00", true, "2026-06-15T14:00:00"),
        row("began yesterday", "2026-06-14T22:00:00", false, "2026-06-15T18:00:00"),
      ])
    ).toEqual({
      "began yesterday": "now",
      "done on now": "quiet",
      "next today": "next",
      "on now": "now",
      "starts now": "now",
    });
  });
});

describe("nowUntil", () => {
  it("is the end of a timed page whose range holds now, from its first minute to before its last", () => {
    expect(nowUntil("2026-06-15T11:00:00", "2026-06-15T13:00:00", NOW)).toEqual(
      new Date(2026, 5, 15, 13, 0)
    );
    expect(nowUntil("2026-06-15T12:00:00", "2026-06-15T13:00:00", NOW)).not.toBeNull();
    expect(nowUntil("2026-06-15T11:00:00", "2026-06-15T12:00:00", NOW)).toBeNull();
    expect(nowUntil("2026-06-15T12:30:00", "2026-06-15T13:00:00", NOW)).toBeNull();
  });

  it("is null for a page with no end or an all-day one", () => {
    expect(nowUntil("2026-06-15T11:00:00", null, NOW)).toBeNull();
    expect(nowUntil("2026-06-15", "2026-06-16", NOW)).toBeNull();
  });
});

describe("formatNowUntil", () => {
  it("says when it ends, naming the day when that isn't today", () => {
    expect(formatNowUntil(new Date(2026, 5, 15, 13, 0), NOW)).toBe("Now, until 1:00pm");
    expect(formatNowUntil(new Date(2026, 5, 16, 1, 0), NOW)).toBe("Now, until Tue 1:00am");
  });
});

describe("formatPageDate", () => {
  it("shows the time for a timed schedule today", () => {
    const { isPast, label } = formatPageDate("2026-06-15T14:00:00");
    expect(label).toBe("2:00pm");
    expect(isPast).toBe(false);
  });

  it("marks an earlier time today as past", () => {
    expect(formatPageDate("2026-06-15T09:00:00").isPast).toBe(true);
  });

  it("shows a short date for a timed schedule on another day", () => {
    expect(formatPageDate("2026-06-18T14:00:00").label).toBe("Jun 18");
  });

  it("appends the year only outside the current one", () => {
    expect(formatPageDate("2027-01-04").label).toBe("Jan 4, 2027");
    expect(formatPageDate("2026-01-04").label).toBe("Jan 4");
  });

  it("says Today for an all-day date today", () => {
    expect(formatPageDate("2026-06-15").label).toBe("Today");
  });

  it("says Tomorrow for tomorrow, timed or all day, as the page's own chip does", () => {
    expect(formatPageDate("2026-06-16").label).toBe("Tomorrow");
    expect(formatPageDate("2026-06-16T14:00:00").label).toBe("Tomorrow");
    expect(formatPageDate("2026-06-17").label).toBe("Jun 17");
  });

  it("treats today's all-day date as not past", () => {
    expect(formatPageDate("2026-06-15").isPast).toBe(false);
    expect(formatPageDate("2026-06-14").isPast).toBe(true);
  });

  it("tooltips an all-day date without a time and a timed one with it", () => {
    expect(formatPageDate("2026-06-15").tooltip).toBe("Monday, June 15, 2026");
    expect(formatPageDate("2026-06-15T14:00:00").tooltip).toBe("Monday, June 15, 2026 at 2:00pm");
  });
});

describe("formatDateDone", () => {
  it("names the date finished and the next one, now showing", () => {
    expect(formatDateDone({ count: 1, date: "2026-06-15" }, "2026-06-16T09:30:00", NOW)).toBe(
      "Mon, Jun 15 is done. This is the next one: tomorrow, 9:30am"
    );
  });

  it("counts several dates finished at once", () => {
    expect(formatDateDone({ count: 4, date: "2026-06-11" }, "2026-06-15", NOW)).toBe(
      "4 days are done. This is the next one: today"
    );
  });
});

describe("formatComesBack", () => {
  it("names tomorrow and its time", () => {
    expect(formatComesBack("2026-06-16T09:30:00", NOW)).toBe("Back tomorrow, 9:30am");
    expect(formatComesBack("2026-06-16", NOW)).toBe("Back tomorrow");
  });

  it("names today", () => {
    expect(formatComesBack("2026-06-15T17:00:00", NOW)).toBe("Back today, 5:00pm");
    expect(formatComesBack("2026-06-15", NOW)).toBe("Back today");
  });

  it("names a later day by its weekday and date", () => {
    expect(formatComesBack("2026-06-22T09:30:00", NOW)).toBe("Back Mon, Jun 22, 9:30am");
    expect(formatComesBack("2026-06-22", NOW)).toBe("Back Mon, Jun 22");
  });
});
