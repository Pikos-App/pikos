// Date chip labels for the page list. Locale is left to the system so these read the way the
// rest of the app does.

import { addDays, endOfDay, format, isSameDay, startOfDay } from "date-fns";

import { isAllDayIso, parseLocalISO } from "../utils/dates";
import { formatClockTime } from "./formatTime";

export interface PageDateLabel {
  label: string;
  isPast: boolean;
  tooltip: string;
}

export function formatCompactTime(date: Date): string {
  return formatClockTime(date.getHours(), date.getMinutes());
}

/** Full-word date for a tooltip: "Monday, March 23, 2026". */
export function formatLongDate(date: Date): string {
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
    weekday: "long",
    year: "numeric",
  });
}

function tooltipFor(iso: string): string {
  const date = parseLocalISO(iso);
  return isAllDayIso(iso)
    ? formatLongDate(date)
    : `${formatLongDate(date)} at ${formatCompactTime(date)}`;
}

/** An all-day date is due for the whole of its day, so it counts from that day's start, not from now. */
export function isDueSoon(iso: string, now: Date = new Date()): boolean {
  const date = parseLocalISO(iso);
  const windowStart = isAllDayIso(iso) ? startOfDay(now) : now;
  const windowEnd = endOfDay(addDays(now, 3));

  return date >= windowStart && date <= windowEnd;
}

/** How a list row's date is coloured: red, amber, teal for the page on now, or the tertiary grey
 *  every other date takes. */
export type RowDateTone = "overdue" | "next" | "now" | "quiet";

export interface DatedRow {
  id: string;
  start: string;
  end?: string | null | undefined;
  isDone: boolean;
}

/**
 * The end of a timed page whose range holds `now`, from its start up to but not at its end, or
 * null. A page with no end, or an all-day one, is never on now: it has no range for now to sit in.
 */
export function nowUntil(start: string, end: string | null | undefined, now: Date): Date | null {
  const isTimedRange = !!end && !isAllDayIso(start) && !isAllDayIso(end);
  if (!isTimedRange) return null;

  const until = parseLocalISO(end);
  const isOn = parseLocalISO(start) <= now && now < until;

  return isOn ? until : null;
}

/** "Now, until 8:00am", with the weekday when it ends on another day: "Now, until Wed 1:00am". */
export function formatNowUntil(until: Date, now: Date): string {
  const time = formatCompactTime(until);

  return isSameDay(until, now)
    ? `Now, until ${time}`
    : `Now, until ${format(until, "EEE")} ${time}`;
}

/**
 * The one row in a list whose date is amber: the earliest open timed page still ahead today, or,
 * once no timed page is left ahead, the first open all-day page today in the list's order. Amber
 * on every page due within days coloured nearly every row by late morning.
 */
export function nextDueTodayId(rows: readonly DatedRow[], now: Date): string | undefined {
  const todayEnd = endOfDay(now);
  const openToday = rows.filter((row) => {
    const date = parseLocalISO(row.start);
    return !row.isDone && date >= startOfDay(now) && date <= todayEnd;
  });
  const timedAhead = openToday.filter(
    (row) =>
      !isAllDayIso(row.start) &&
      parseLocalISO(row.start) >= now &&
      nowUntil(row.start, row.end, now) === null
  );

  if (timedAhead.length > 0) {
    return timedAhead.reduce((a, b) => (parseLocalISO(b.start) < parseLocalISO(a.start) ? b : a))
      .id;
  }

  return openToday.find((row) => isAllDayIso(row.start))?.id;
}

/** Red only for an open page from an earlier day, so a time already past today stays grey. A page
 *  on now is teal, even one that began on an earlier day. */
export function rowDateTone(
  start: string,
  end: string | null | undefined,
  isDone: boolean,
  isNextDue: boolean,
  now: Date
): RowDateTone {
  const isEarlierDay = parseLocalISO(start) < startOfDay(now);

  if (isDone) return "quiet";
  if (nowUntil(start, end, now)) return "now";
  if (isEarlierDay) return "overdue";

  return isNextDue ? "next" : "quiet";
}

export function formatPageDate(iso: string, now: Date = new Date()): PageDateLabel {
  const isAllDay = isAllDayIso(iso);
  const date = parseLocalISO(iso);
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrowMidnight = addDays(todayMidnight, 1);
  const isPast = isAllDay ? date < todayMidnight : date < now;
  const isToday = date >= todayMidnight && date < tomorrowMidnight;

  const tooltip = tooltipFor(iso);

  // A timed event today shows its time, which keeps it distinct from an all-day event that day.
  if (!isAllDay && isToday) {
    return { isPast, label: formatCompactTime(date), tooltip };
  }

  if (isToday) {
    return { isPast, label: "Today", tooltip };
  }

  if (isSameDay(date, tomorrowMidnight)) {
    return { isPast, label: "Tomorrow", tooltip };
  }

  const label = date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });

  return { isPast, label, tooltip };
}

/**
 * When a ticked repeating page comes back: "Back tomorrow, 9:30am", "Back today, 5:00pm",
 * "Back Wed, Sep 16" further out. Shown on the row as it leaves and spoken to VoiceOver, one wording
 * for both so a sighted person and a listener hear the same thing.
 */
export function formatComesBack(nextStart: string, now: Date = new Date()): string {
  return `Back ${formatDayAndTime(nextStart, now)}`;
}

/**
 * What an open repeating page says once a date of it is ticked, since the page then shows its next
 * date: "Mon, Jun 15 is done. This is the next one: tomorrow, 9:30am". Several dates ticked at once
 * are counted.
 */
export function formatDateDone(
  { count, date }: { count: number; date: string },
  nextStart: string,
  now: Date = new Date()
): string {
  const isOne = count === 1;
  const finished = isOne
    ? `${format(parseLocalISO(date), "EEE, MMM d")} is done`
    : `${count} days are done`;

  return `${finished}. This is the next one: ${formatDayAndTime(nextStart, now)}`;
}

function formatDayAndTime(start: string, now: Date): string {
  const date = parseLocalISO(start);
  const time = isAllDayIso(start) ? null : formatCompactTime(date);

  const day = isSameDay(date, now)
    ? "today"
    : isSameDay(date, addDays(now, 1))
      ? "tomorrow"
      : format(date, "EEE, MMM d");
  return time ? `${day}, ${time}` : day;
}
