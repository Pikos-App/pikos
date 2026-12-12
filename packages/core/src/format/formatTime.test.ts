import { afterEach, describe, expect, it } from "vitest";

import { formatMultiDayTimeRange, formatTimeRange } from "../calendar/calendarTimeFormat";
import { formatSchedule } from "../import/utils";
import { formatTriggerLabel, TIME_SLOTS } from "./dateTimePicker";
import {
  formatClockTime,
  formatGridTime,
  formatGridTimeParts,
  setClockIs24Hour,
} from "./formatTime";
import { formatCompactTime, formatPageDate } from "./pageDateLabel";

describe("formatGridTime", () => {
  it("formats AM hour without minutes", () => {
    expect(formatGridTime(new Date(2026, 0, 1, 9, 0))).toBe("9 AM");
  });

  it("formats PM hour with minutes", () => {
    expect(formatGridTime(new Date(2026, 0, 1, 14, 30))).toBe("2:30 PM");
  });

  it("renders midnight as 12 AM", () => {
    expect(formatGridTime(new Date(2026, 0, 1, 0, 0))).toBe("12 AM");
  });

  it("renders noon as 12 PM", () => {
    expect(formatGridTime(new Date(2026, 0, 1, 12, 0))).toBe("12 PM");
  });

  it("omits the period when period: false", () => {
    expect(formatGridTime(new Date(2026, 0, 1, 9, 30), { period: false })).toBe("9:30");
  });
});

describe("formatGridTimeParts", () => {
  it("pads single-digit minutes", () => {
    expect(formatGridTimeParts(9, 5)).toBe("9:05 AM");
  });

  it("uses 12 for 0 and 12", () => {
    expect(formatGridTimeParts(0, 0)).toBe("12 AM");
    expect(formatGridTimeParts(12, 0)).toBe("12 PM");
  });
});

describe("formatClockTime", () => {
  it("keeps the minute and lowercases the period", () => {
    expect(formatClockTime(0, 0)).toBe("12:00am");
    expect(formatClockTime(9, 5)).toBe("9:05am");
    expect(formatClockTime(12, 30)).toBe("12:30pm");
    expect(formatClockTime(23, 15)).toBe("11:15pm");
  });

  // Nothing but `formatClockTime` may write a clock time.
  it("is the format every non-grid surface uses", () => {
    expect(formatCompactTime(new Date(2026, 5, 15, 14, 0))).toBe("2:00pm");
    expect(TIME_SLOTS[56]?.label).toBe("2:00pm");
    expect(formatTriggerLabel("2026-06-15T14:00:00", null, false).label).toContain("2:00pm");
  });
});

describe("on a 24-hour device", () => {
  afterEach(() => setClockIs24Hour(false));

  it("writes every clock time in 24 hours", () => {
    setClockIs24Hour(true);

    expect(formatClockTime(0, 0)).toBe("00:00");
    expect(formatClockTime(9, 5)).toBe("09:05");
    expect(formatClockTime(15, 0)).toBe("15:00");
    expect(TIME_SLOTS[56]?.label).toBe("14:00");
    expect(formatTriggerLabel("2026-06-15T14:00:00", null, false).label).toContain("14:00");
    expect(formatPageDate("2026-06-15T14:00:00").tooltip).toBe("Monday, June 15, 2026 at 14:00");
    expect(formatSchedule("2026-06-15T14:30:00")).toBe("Jun 15, 14:30");
  });

  it("writes the calendar grid in 24 hours, with the minutes on the hour too", () => {
    setClockIs24Hour(true);
    const nine = new Date(2026, 2, 16, 9, 0);
    const halfTen = new Date(2026, 2, 16, 10, 30);
    const wednesday = new Date(2026, 2, 18, 17, 0);

    expect(formatGridTimeParts(0, 0)).toBe("00:00");
    expect(formatTimeRange(nine, halfTen)).toBe("09:00–10:30");
    expect(formatMultiDayTimeRange(nine, wednesday)).toBe("09:00 Mon – 17:00 Wed");
  });
});
