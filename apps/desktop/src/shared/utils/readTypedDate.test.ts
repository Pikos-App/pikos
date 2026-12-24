import { describe, expect, it } from "vitest";

import { readTypedDate } from "./readTypedDate";

const NOW = new Date(2026, 8, 15, 11, 20);
const PICKED = new Date(2026, 8, 20);

describe("the date picker's typed line", () => {
  it("reads a day and a time together", () => {
    expect(readTypedDate("fri 4pm", PICKED, NOW)).toEqual({
      day: new Date(2026, 8, 18),
      time: { hour24: 16, minute: 0 },
    });
  });

  it("puts a bare time on the day already picked", () => {
    expect(readTypedDate("3:30pm", PICKED, NOW)).toEqual({
      day: PICKED,
      time: { hour24: 15, minute: 30 },
    });
  });

  it("reads a day alone as all day", () => {
    expect(readTypedDate("tomorrow", PICKED, NOW)).toEqual({
      day: new Date(2026, 8, 16),
      time: null,
    });
  });

  it("reads nothing from words that name no date", () => {
    expect(readTypedDate("frobnicate", PICKED, NOW)).toBeNull();
    expect(readTypedDate("  ", PICKED, NOW)).toBeNull();
  });
});
