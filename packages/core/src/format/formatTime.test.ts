import { afterEach, describe, expect, it } from "vitest";

import { formatSchedule } from "../import/utils";
import { formatTriggerLabel, TIME_SLOTS } from "./dateTimePicker";
import {
  formatClockTime,
  formatHourLine,
  formatMultiDayTimeRange,
  formatTimeRange,
  setClockIs24Hour,
} from "./formatTime";
import { formatCompactTime, formatPageDate } from "./pageDateLabel";

describe("formatHourLine", () => {
  it("writes the hour with its period and no minutes", () => {
    expect(formatHourLine(9)).toBe("9am");
    expect(formatHourLine(11)).toBe("11am");
    expect(formatHourLine(15)).toBe("3pm");
  });

  it("writes midnight as 12am and noon as 12pm", () => {
    expect(formatHourLine(0)).toBe("12am");
    expect(formatHourLine(12)).toBe("12pm");
  });
});

describe("formatTimeRange", () => {
  const at = (hour: number, minute = 0, day = 15) => new Date(2026, 2, day, hour, minute);

  it("writes a shared period once, after the end", () => {
    expect(formatTimeRange(at(9), at(10, 30))).toBe("9–10:30am");
    expect(formatTimeRange(at(13), at(14, 30))).toBe("1–2:30pm");
  });

  it("writes both periods when the ends differ", () => {
    expect(formatTimeRange(at(11, 30), at(13))).toBe("11:30am–1pm");
  });

  it("reads noon as pm and midnight as am", () => {
    expect(formatTimeRange(at(11), at(12))).toBe("11am–12pm");
    expect(formatTimeRange(at(11), at(12, 30))).toBe("11am–12:30pm");
    expect(formatTimeRange(at(12), at(13))).toBe("12–1pm");
    expect(formatTimeRange(at(0), at(1))).toBe("12–1am");
    expect(formatTimeRange(at(22), at(0, 0, 16))).toBe("10pm–12am");
  });

  it("writes a range crossing midnight with both periods", () => {
    expect(formatTimeRange(at(23), at(1, 30, 16))).toBe("11pm–1:30am");
  });

  // qa: SCHED-02:2
  it("writes a range with no length as a single time", () => {
    expect(formatTimeRange(at(1), at(1))).toBe("1am");
    expect(formatTimeRange(at(1, 15), at(1, 15))).toBe("1:15am");
  });
});

describe("formatMultiDayTimeRange", () => {
  it("writes the day of week after each end", () => {
    expect(formatMultiDayTimeRange(new Date(2026, 2, 17, 10), new Date(2026, 2, 19, 17))).toBe(
      "10am Tue – 5pm Thu"
    );
  });

  it("keeps minutes off the hour", () => {
    expect(
      formatMultiDayTimeRange(new Date(2026, 2, 16, 9, 30), new Date(2026, 2, 18, 14, 15))
    ).toBe("9:30am Mon – 2:15pm Wed");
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
    expect(
      formatTriggerLabel("2026-06-15T14:00:00", null, false, new Date(2026, 5, 15, 9, 0)).label
    ).toContain("2:00pm");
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
    expect(
      formatTriggerLabel("2026-06-15T14:00:00", null, false, new Date(2026, 5, 15, 9, 0)).label
    ).toContain("14:00");
    expect(formatPageDate("2026-06-15T14:00:00").tooltip).toBe("Monday, June 15, 2026 at 14:00");
    expect(formatSchedule("2026-06-15T14:30:00")).toBe("Jun 15, 14:30");
  });

  it("writes an hour line as the two-digit hour", () => {
    setClockIs24Hour(true);

    expect(formatHourLine(0)).toBe("00");
    expect(formatHourLine(9)).toBe("09");
    expect(formatHourLine(11)).toBe("11");
    expect(formatHourLine(12)).toBe("12");
    expect(formatHourLine(23)).toBe("23");
  });

  it("writes a range with the minutes on both ends", () => {
    setClockIs24Hour(true);
    const at = (hour: number, minute = 0, day = 16) => new Date(2026, 2, day, hour, minute);

    expect(formatTimeRange(at(11), at(12, 30))).toBe("11:00–12:30");
    expect(formatTimeRange(at(11, 30), at(13))).toBe("11:30–13:00");
    expect(formatTimeRange(at(11), at(12))).toBe("11:00–12:00");
    expect(formatTimeRange(at(0), at(1))).toBe("00:00–01:00");
    expect(formatTimeRange(at(23), at(1, 30, 17))).toBe("23:00–01:30");
    expect(formatTimeRange(at(9), at(9))).toBe("09:00");
    expect(formatMultiDayTimeRange(at(9), at(17, 0, 18))).toBe("09:00 Mon – 17:00 Wed");
  });
});
