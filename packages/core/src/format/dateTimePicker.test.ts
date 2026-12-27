import { describe, expect, it } from "vitest";

import {
  computeEndTimeLabel,
  formatDurationLabel,
  formatTriggerLabel,
  parseCustomDurationStr,
  parseCustomTimeStr,
  TIME_SLOTS,
  toISODateOnly,
  toISODateTime,
} from "./dateTimePicker";

// An all-day span reads as the explicit range ("May 2–10"), not a day count.

describe("formatTriggerLabel", () => {
  const NOW = new Date("2026-04-21T12:00:00");

  it("timed page on now: 'Now, until' its end, and back to its time once it ends", () => {
    const on = formatTriggerLabel("2026-04-21T11:00:00", "2026-04-21T12:30:00", false, NOW);
    expect(on).toEqual({ isNow: true, isOverdue: false, label: "Now, until 12:30pm" });

    const ended = formatTriggerLabel("2026-04-21T11:00:00", "2026-04-21T12:00:00", false, NOW);
    expect(ended.label).toBe("Today · 11:00am · 1h");
    expect(ended.isNow).toBe(false);

    const done = formatTriggerLabel("2026-04-21T11:00:00", "2026-04-21T12:30:00", true, NOW);
    expect(done.label).toBe("Today · 11:00am · 1h 30m");
  });

  it("all-day multi-day span: explicit 'May 2–10'", () => {
    const r = formatTriggerLabel("2026-05-02", "2026-05-10", false, NOW);
    expect(r.label).toBe("May 2–10");
  });

  it("all-day multi-day span (cross-month): 'May 30–Jun 3'", () => {
    const r = formatTriggerLabel("2026-05-30", "2026-06-03", false, NOW);
    expect(r.label).toBe("May 30–Jun 3");
  });

  it("all-day single-day today: 'Today' (no suffix)", () => {
    const r = formatTriggerLabel("2026-04-21", null, false, NOW);
    expect(r.label).toBe("Today");
  });

  it("all-day single-day tomorrow: 'Tomorrow'", () => {
    const r = formatTriggerLabel("2026-04-22", null, false, NOW);
    expect(r.label).toBe("Tomorrow");
  });

  it("all-day single-day absolute leads with the weekday: 'Fri, May 15'", () => {
    const r = formatTriggerLabel("2026-05-15", null, false, NOW);
    expect(r.label).toBe("Fri, May 15");
  });

  it("timed today with duration: 'Today · 3:00pm · 1h'", () => {
    const r = formatTriggerLabel("2026-04-21T15:00:00", "2026-04-21T16:00:00", false, NOW);
    expect(r.label).toBe("Today · 3:00pm · 1h");
  });

  it("timed future date leads with the weekday: 'Fri, May 15 · 3:00pm'", () => {
    const r = formatTriggerLabel("2026-05-15T15:00:00", null, false, NOW);
    expect(r.label).toBe("Fri, May 15 · 3:00pm");
  });

  it("timed future date with a length: 'Fri, May 15 · 3:00pm · 1h'", () => {
    const r = formatTriggerLabel("2026-05-15T15:00:00", "2026-05-15T16:00:00", false, NOW);
    expect(r.label).toBe("Fri, May 15 · 3:00pm · 1h");
  });

  it("timed tomorrow stays 'Tomorrow'", () => {
    const r = formatTriggerLabel("2026-04-22T09:30:00", null, false, NOW);
    expect(r.label).toBe("Tomorrow · 9:30am");
  });

  it("end equal to start (no span): falls back to single-day label", () => {
    const r = formatTriggerLabel("2026-05-02", "2026-05-02", false, NOW);
    expect(r.label).toBe("Sat, May 2");
  });

  it("all-day page from an earlier day: overdue", () => {
    const r = formatTriggerLabel("2026-04-10", null, false, NOW);
    expect(r.isOverdue).toBe(true);
  });

  it("timed page from an earlier day: overdue", () => {
    const r = formatTriggerLabel("2026-04-20T09:00:00", "2026-04-20T10:00:00", false, NOW);
    expect(r.isOverdue).toBe(true);
  });

  it("a done page from an earlier day: not overdue", () => {
    const r = formatTriggerLabel("2026-04-10", null, true, NOW);
    expect(r.isOverdue).toBe(false);
  });

  it("all-day multi-day that ends in the future: not overdue", () => {
    const r = formatTriggerLabel("2026-04-22", "2026-04-30", false, NOW);
    expect(r.isOverdue).toBe(false);
  });

  it("all-day span that began yesterday and ends tomorrow: not overdue", () => {
    const r = formatTriggerLabel("2026-04-20", "2026-04-22", false, NOW);
    expect(r.isOverdue).toBe(false);
  });

  it("timed page under way: not overdue, and on now", () => {
    const r = formatTriggerLabel("2026-04-21T11:30:00", "2026-04-21T12:15:00", false, NOW);
    expect(r.isOverdue).toBe(false);
    expect(r.label).toBe("Now, until 12:15pm");
  });

  it("timed page whose time has gone by today: not overdue, as in the list", () => {
    const r = formatTriggerLabel("2026-04-21T07:00:00", null, false, NOW);
    expect(r.isOverdue).toBe(false);
    expect(r.label).toBe("Today · 7:00am");
  });

  it("timed page tomorrow: 'Tomorrow · 3:00pm', not overdue", () => {
    const r = formatTriggerLabel("2026-04-22T15:00:00", null, false, NOW);
    expect(r.isOverdue).toBe(false);
    expect(r.label).toBe("Tomorrow · 3:00pm");
  });

  it("names the day from the time it is given, so a page left open overnight reads Today", () => {
    const pastMidnight = new Date("2026-04-22T00:30:00");
    const r = formatTriggerLabel("2026-04-22T07:00:00", null, false, pastMidnight);
    expect(r.label).toBe("Today · 7:00am");
  });

  it("turns red from the time it is given once the page's day has gone", () => {
    const nextDay = new Date("2026-04-22T08:00:00");
    expect(formatTriggerLabel("2026-04-21", null, false, nextDay).isOverdue).toBe(true);
  });
});

describe("parseCustomDurationStr", () => {
  it("plain numbers are minutes", () => {
    expect(parseCustomDurationStr("10")).toBe(10);
    expect(parseCustomDurationStr("60")).toBe(60);
    expect(parseCustomDurationStr("600")).toBe(600);
  });

  it("hour units: h/hr/hrs/hour/hours", () => {
    for (const s of ["1h", "1hr", "1hrs", "1hour", "1hours", "1 hr", "1 hour"]) {
      expect(parseCustomDurationStr(s)).toBe(60);
    }
    expect(parseCustomDurationStr("1.5h")).toBe(90);
  });

  it("minute units: m/min/mins/minute/minutes", () => {
    for (const s of ["20m", "20min", "20mins", "20minute", "20minutes", "20 min"]) {
      expect(parseCustomDurationStr(s)).toBe(20);
    }
  });

  it("combined hours + minutes, any spacing", () => {
    for (const s of ["1h20m", "1h 20m", "1hr20min", "1hr 20min", "1 hour 20 mins"]) {
      expect(parseCustomDurationStr(s)).toBe(80);
    }
  });

  it("rejects junk and non-positive", () => {
    expect(parseCustomDurationStr("")).toBeNull();
    expect(parseCustomDurationStr("abc")).toBeNull();
    expect(parseCustomDurationStr("1h20")).toBeNull();
    expect(parseCustomDurationStr("0")).toBeNull();
    expect(parseCustomDurationStr("0h0m")).toBeNull();
  });
});

describe("parseCustomTimeStr", () => {
  it("24-hour and bare-hour inputs", () => {
    expect(parseCustomTimeStr("15:30")).toEqual({ hour24: 15, minute: 30 });
    expect(parseCustomTimeStr("9")).toEqual({ hour24: 9, minute: 0 });
    expect(parseCustomTimeStr("0:00")).toEqual({ hour24: 0, minute: 0 });
  });

  it("12-hour am/pm with optional space", () => {
    expect(parseCustomTimeStr("3pm")).toEqual({ hour24: 15, minute: 0 });
    expect(parseCustomTimeStr("3:15 PM")).toEqual({ hour24: 15, minute: 15 });
    expect(parseCustomTimeStr("12am")).toEqual({ hour24: 0, minute: 0 });
    expect(parseCustomTimeStr("12pm")).toEqual({ hour24: 12, minute: 0 });
  });

  it("rejects out-of-range and junk", () => {
    expect(parseCustomTimeStr("25:00")).toBeNull();
    expect(parseCustomTimeStr("9:99")).toBeNull();
    expect(parseCustomTimeStr("13pm")).toBeNull();
    expect(parseCustomTimeStr("abc")).toBeNull();
  });
});

describe("ISO builders", () => {
  it("formats a date as a date-only ISO string", () => {
    expect(toISODateOnly(new Date(2026, 2, 5))).toBe("2026-03-05");
  });

  it("pads hour and minute into a local datetime ISO string", () => {
    expect(toISODateTime(new Date(2026, 2, 5), 9, 5)).toBe("2026-03-05T09:05:00");
    expect(toISODateTime(new Date(2026, 2, 5), 23, 45)).toBe("2026-03-05T23:45:00");
  });
});

describe("time and duration labels", () => {
  it("drops the minute segment from whole-hour durations", () => {
    expect(formatDurationLabel(45)).toBe("45m");
    expect(formatDurationLabel(60)).toBe("1h");
    expect(formatDurationLabel(150)).toBe("2h 30m");
  });

  it("adds a duration to a start time and wraps past midnight", () => {
    expect(computeEndTimeLabel(9, 0, 90)).toBe("10:30am");
    expect(computeEndTimeLabel(23, 30, 60)).toBe("12:30am");
  });

  it("builds a quarter-hour slot for every 15 minutes of the day", () => {
    expect(TIME_SLOTS).toHaveLength(96);
    expect(TIME_SLOTS[0]).toEqual({ hour24: 0, idx: 0, label: "12:00am", minute: 0 });
    expect(TIME_SLOTS[95]).toEqual({ hour24: 23, idx: 95, label: "11:45pm", minute: 45 });
  });
});
