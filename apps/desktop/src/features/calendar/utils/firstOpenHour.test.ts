import type { PageSummary } from "@pikos/core";
import { describe, expect, it } from "vitest";

import { firstOpenHour, openingHour } from "./firstOpenHour";

const DAY = new Date(2026, 8, 15);

function page(scheduledStart: string, status: "done" | "not_started" = "not_started") {
  return { scheduledStart, status } as PageSummary;
}

describe("firstOpenHour", () => {
  it("is the earliest open block's start", () => {
    const pages = [page("2026-09-15T09:30:00"), page("2026-09-15T07:15:00")];

    expect(firstOpenHour(pages, DAY)).toBe(7.25);
  });

  it("passes over done blocks", () => {
    const pages = [page("2026-09-15T07:00:00", "done"), page("2026-09-15T10:00:00")];

    expect(firstOpenHour(pages, DAY)).toBe(10);
  });

  it("starts a block from the night before at midnight", () => {
    expect(firstOpenHour([page("2026-09-14T23:00:00")], DAY)).toBe(0);
  });

  it("is null for a day with nothing open", () => {
    expect(firstOpenHour([page("2026-09-15T07:00:00", "done")], DAY)).toBeNull();
  });
});

describe("openingHour", () => {
  const days = [new Date(2026, 8, 14), DAY, new Date(2026, 8, 16)];
  const tomorrows = [page("2026-09-16T09:00:00")];

  it("is today's first open block", () => {
    expect(openingHour(days, [[], [page("2026-09-15T08:00:00")], tomorrows], DAY, true)).toBe(8);
  });

  it("is tomorrow's on a first launch with today empty, where the starter pages are", () => {
    expect(openingHour(days, [[], [], tomorrows], DAY, true)).toBe(9);
  });

  it("isn't tomorrow's on any other launch", () => {
    expect(openingHour(days, [[], [], tomorrows], DAY, false)).toBeNull();
  });

  it("is null for a week without today", () => {
    expect(openingHour(days, [[], [], tomorrows], new Date(2026, 8, 30), true)).toBeNull();
  });
});
