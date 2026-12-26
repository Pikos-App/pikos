import type { PageSummary } from "@pikos/core";
import { isOpen, parseLocalISO, viewerStart } from "@pikos/core";
import { isSameDay, startOfDay } from "date-fns";

/**
 * The hour `day`'s earliest open timed block starts, from the day's timed pages, or null when it has
 * none. A block that began the day before starts this one at midnight.
 */
export function firstOpenHour(dayPages: readonly PageSummary[], day: Date): number | null {
  const dayStart = startOfDay(day).getTime();
  let earliest: number | null = null;

  for (const page of dayPages) {
    const start = viewerStart(page);
    if (!start || !isOpen(page)) continue;

    const startsAt = Math.max(parseLocalISO(start).getTime(), dayStart);
    if (earliest === null || startsAt < earliest) earliest = startsAt;
  }

  return earliest === null ? null : (earliest - dayStart) / 3_600_000;
}

/**
 * The hour the calendar opens on: today's first open block, or on a first launch, with today
 * empty, tomorrow's, where the starter pages wait. Null off this week, or with nothing to show.
 */
export function openingHour(
  days: Date[],
  pagesByDay: PageSummary[][],
  today: Date,
  isFirstLaunch: boolean
): number | null {
  const todayIndex = days.findIndex((day) => isSameDay(day, today));
  if (todayIndex < 0) return null;

  const todays = firstOpenHour(pagesByDay[todayIndex] ?? [], today);
  const tomorrow = days[todayIndex + 1];
  if (todays !== null || !isFirstLaunch || !tomorrow) return todays;

  return firstOpenHour(pagesByDay[todayIndex + 1] ?? [], tomorrow);
}
