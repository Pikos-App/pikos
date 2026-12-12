import { afterEach, describe, expect, it, vi } from "vitest";

import { STORAGE_KEYS } from "@/shared/constants/storage";

import { resetPreferences } from "./resetPreferences";

describe("resetPreferences", () => {
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  // qa: SET-13
  it("drops what Settings controls, keeps the window's layout, and reloads", () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    localStorage.setItem(STORAGE_KEYS.theme, '"dark"');
    localStorage.setItem(STORAGE_KEYS.calendarDensity, "30");
    localStorage.setItem(STORAGE_KEYS.defaultReminderMinutes, "30");
    localStorage.setItem(STORAGE_KEYS.leftPanelWidth, "300");

    resetPreferences();

    expect(localStorage.getItem(STORAGE_KEYS.theme)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.calendarDensity)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.defaultReminderMinutes)).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.leftPanelWidth)).toBe("300");
    expect(reload).toHaveBeenCalledOnce();
  });
});
