import {
  buildCalendarDays,
  buildMonthGrid,
  type CalendarDayCount,
  clampDayCount,
  formatDateOnly,
  getCalendarDayCount,
  monthGridDays,
} from "@pikos/core";
import { isSameDay } from "date-fns";

import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { useCalendarDate } from "@/shared/context/CalendarDateContext";
import { useCalendarSettings } from "@/shared/context/CalendarSettingsContext";
import { useLayoutMode } from "@/shared/hooks/useLayoutMode";
import { useNow } from "@/shared/hooks/useNow";

/**
 * The days the time grid shows: one in day view, else the preferred count, capped by what the
 * window can hold. The grid and the header's arrows both read it, so a step never skips the days
 * not shown.
 */
export function useCalendarDayCount(): CalendarDayCount {
  const { dayCount: preferredDayCount, viewMode } = useCalendarSettings();
  const layoutMode = useLayoutMode();

  const isDayView = viewMode === "day";
  if (isDayView) return 1;

  return clampDayCount(preferredDayCount, getCalendarDayCount(layoutMode));
}

/** The days the calendar shows: the month's padded grid, or the run of days around its date. */
export function useCalendarDays() {
  const { referenceDate } = useCalendarDate();
  const { weekStart } = useAppSettings();
  const { viewMode } = useCalendarSettings();
  const dayCount = useCalendarDayCount();
  const isMonth = viewMode === "month";
  // The padded grid (up to 42 days), not the month, so the padding rows get their pages and
  // occurrences too.
  const monthWeeks = buildMonthGrid(referenceDate, weekStart);
  const days = isMonth
    ? monthGridDays(monthWeeks)
    : buildCalendarDays(referenceDate, dayCount, weekStart);

  return { days, isMonth, monthWeeks };
}

/**
 * The `YYYY-MM-DD` the calendar is being looked at on: today while today is on screen, else the
 * day it was moved to. The calendar's date alone would do neither, since it is kept across
 * launches and a week opened on Monday still holds Monday on Wednesday.
 */
export function useCalendarDayInView(): string {
  const { referenceDate } = useCalendarDate();
  const { days } = useCalendarDays();
  const today = useNow();

  const showsToday = days.some((day) => isSameDay(day, today));

  return formatDateOnly(showsToday ? today : referenceDate);
}
