import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { STORAGE_KEYS } from "@/shared/constants/storage";

import { followLastUse, forgetAnEarlierDaysScroll, openOnTodayAfterAWhile } from "./lastUse";

const NINE_AM = new Date(2026, 5, 9, 9, 0).getTime();
const HOUR_MS = 60 * 60 * 1000;

function leaveOpen(left: { hoursAgo: number | null; page: string | null }) {
  localStorage.setItem(STORAGE_KEYS.lastActiveViewId, JSON.stringify("work"));
  localStorage.setItem(STORAGE_KEYS.lastActivePageId, JSON.stringify(left.page));
  localStorage.setItem(STORAGE_KEYS.lastEditorPageId, JSON.stringify("older"));
  localStorage.setItem(STORAGE_KEYS.rightPanel, JSON.stringify("editor"));
  localStorage.setItem(STORAGE_KEYS.calendarReferenceDate, JSON.stringify("2026-06-01T09:00:00Z"));
  localStorage.setItem(STORAGE_KEYS.calendarScrollHour, "18");
  if (left.hoursAgo !== null) {
    localStorage.setItem(STORAGE_KEYS.lastUsedAt, String(NINE_AM - left.hoursAgo * HOUR_MS));
  }
}

function stored(key: string): unknown {
  return JSON.parse(localStorage.getItem(key) ?? "null");
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ now: NINE_AM, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe("openOnTodayAfterAWhile", () => {
  it("opens on Today and today's calendar the next morning, with the page one step back", () => {
    leaveOpen({ hoursAgo: 15, page: "plan" });

    openOnTodayAfterAWhile();

    expect(stored(STORAGE_KEYS.lastActiveViewId)).toBe("today");
    expect(stored(STORAGE_KEYS.rightPanel)).toBe("calendar");
    expect(stored(STORAGE_KEYS.lastActivePageId)).toBeNull();
    expect(stored(STORAGE_KEYS.lastEditorPageId)).toBe("plan");
    expect(stored(STORAGE_KEYS.calendarReferenceDate)).toBeNull();
    expect(stored(STORAGE_KEYS.calendarScrollHour)).toBeNull();
  });

  it("keeps the page the calendar already goes back to when none was open", () => {
    leaveOpen({ hoursAgo: 4, page: null });

    openOnTodayAfterAWhile();

    expect(stored(STORAGE_KEYS.lastEditorPageId)).toBe("older");
  });

  it.each([
    ["within four hours", 3.9],
    ["when no use was ever noted, as after an update from an older version", null],
  ])("comes back to where you left off %s", (_when, hoursAgo) => {
    leaveOpen({ hoursAgo, page: "plan" });
    const before = { ...localStorage };

    openOnTodayAfterAWhile();

    expect({ ...localStorage }).toEqual(before);
  });
});

describe("followLastUse", () => {
  it("notes a click or a key, at most once a minute, until stopped", () => {
    const stop = followLastUse();
    expect(stored(STORAGE_KEYS.lastUsedAt)).toBeNull();

    window.dispatchEvent(new Event("pointerdown"));
    expect(stored(STORAGE_KEYS.lastUsedAt)).toBe(NINE_AM);

    vi.setSystemTime(NINE_AM + 59_000);
    window.dispatchEvent(new Event("keydown"));
    expect(stored(STORAGE_KEYS.lastUsedAt)).toBe(NINE_AM);

    vi.setSystemTime(NINE_AM + 60_000);
    window.dispatchEvent(new Event("keydown"));
    expect(stored(STORAGE_KEYS.lastUsedAt)).toBe(NINE_AM + 60_000);

    stop();
    vi.setSystemTime(NINE_AM + 5 * HOUR_MS);
    window.dispatchEvent(new Event("keydown"));
    expect(stored(STORAGE_KEYS.lastUsedAt)).toBe(NINE_AM + 60_000);
  });
});

describe("forgetAnEarlierDaysScroll", () => {
  it("forgets the calendar's scroll from an earlier day, however recent", () => {
    localStorage.setItem(STORAGE_KEYS.calendarScrollHour, "18");
    localStorage.setItem(STORAGE_KEYS.lastUsedAt, String(new Date(2026, 5, 8, 23, 30).getTime()));

    forgetAnEarlierDaysScroll();

    expect(localStorage.getItem(STORAGE_KEYS.calendarScrollHour)).toBeNull();
  });

  it("keeps a scroll made earlier the same day", () => {
    localStorage.setItem(STORAGE_KEYS.calendarScrollHour, "18");
    localStorage.setItem(STORAGE_KEYS.lastUsedAt, String(new Date(2026, 5, 9, 7, 0).getTime()));

    forgetAnEarlierDaysScroll();

    expect(localStorage.getItem(STORAGE_KEYS.calendarScrollHour)).toBe("18");
  });
});
