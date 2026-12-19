import { isSameDay } from "date-fns";

import { STORAGE_KEYS } from "@/shared/constants/storage";
import { getKeyValueStore } from "@/shared/kv";

/** How long a launch still comes back to where you left off. The phone's `restoreWindow`. */
const RESTORE_WINDOW_MS = 4 * 60 * 60 * 1000;

const SAVE_EVERY_MS = 60_000;

/**
 * Notes when the app was last clicked or typed in. Noted as it's used rather than on quit, which a
 * crash or a restart skips, and not by a timer, which would count a night left open as use.
 */
export function followLastUse(): () => void {
  let savedAt = 0;

  function save() {
    const now = Date.now();
    const isRecent = now - savedAt < SAVE_EVERY_MS;
    if (isRecent) return;

    savedAt = now;
    getKeyValueStore().setItem(STORAGE_KEYS.lastUsedAt, String(now));
  }

  window.addEventListener("pointerdown", save, true);
  window.addEventListener("keydown", save, true);

  return () => {
    window.removeEventListener("pointerdown", save, true);
    window.removeEventListener("keydown", save, true);
  };
}

/**
 * Makes a launch long after the last use open on Today beside today's calendar. The page left open
 * is kept as the one the calendar's button goes back to. Runs before the first render, since the
 * UI state reads these keys once, as it mounts.
 */
export function openOnTodayAfterAWhile(): void {
  const kv = getKeyValueStore();
  const lastUsedAt = kv.getItem(STORAGE_KEYS.lastUsedAt);
  if (lastUsedAt === null) return;

  const wasJustUsed = Date.now() - Number(lastUsedAt) < RESTORE_WINDOW_MS;
  if (wasJustUsed) return;

  const openPageId = kv.getItem(STORAGE_KEYS.lastActivePageId);
  const hadPageOpen = openPageId !== null && openPageId !== "null";
  if (hadPageOpen) kv.setItem(STORAGE_KEYS.lastEditorPageId, openPageId);

  kv.removeItem(STORAGE_KEYS.lastActivePageId);
  kv.setItem(STORAGE_KEYS.lastActiveViewId, JSON.stringify("today"));
  kv.setItem(STORAGE_KEYS.rightPanel, JSON.stringify("calendar"));
  kv.removeItem(STORAGE_KEYS.calendarReferenceDate);
  kv.removeItem(STORAGE_KEYS.calendarScrollHour);
}

/**
 * Lets a new day's calendar open on that day's morning rather than where yesterday's was left: a
 * saved scroll comes back only on the day it was made. Runs before the first render, beside
 * `openOnTodayAfterAWhile`, which drops it after four hours away on any day.
 */
export function forgetAnEarlierDaysScroll(): void {
  const kv = getKeyValueStore();
  const lastUsedAt = kv.getItem(STORAGE_KEYS.lastUsedAt);
  if (lastUsedAt === null) return;

  const isNewDay = !isSameDay(new Date(Number(lastUsedAt)), new Date());
  if (isNewDay) kv.removeItem(STORAGE_KEYS.calendarScrollHour);
}
