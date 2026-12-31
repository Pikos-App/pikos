import { addDays, format, getHours, getMinutes, isSameDay, startOfDay } from "date-fns";

import { isAllDayIso, parseLocalISO } from "../utils/dates";
import { formatDateRange } from "./formatDateRange";
import { formatClockTime } from "./formatTime";
import { formatNowUntil, nowUntil } from "./pageDateLabel";

export function toISODateOnly(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

export function toISODateTime(date: Date, hour24: number, minute: number): string {
  const base = format(date, "yyyy-MM-dd");
  const hourStr = String(hour24).padStart(2, "0");
  const minuteStr = String(minute).padStart(2, "0");
  return `${base}T${hourStr}:${minuteStr}:00`;
}

export function formatDurationLabel(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${totalMinutes}m`;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

export function computeEndTimeLabel(
  hour24: number,
  minute: number,
  durationMinutes: number
): string {
  const totalMinutes = hour24 * 60 + minute + durationMinutes;
  return formatClockTime(Math.floor(totalMinutes / 60) % 24, totalMinutes % 60);
}

/**
 * A date chip's words, and whether it is red. Dates are as quiet as the list's: red marks only an
 * open page that ended on an earlier day, so a time already past today stays grey. The chip is
 * never amber, since only the list can tell which page is next. Today, Tomorrow and red are judged
 * against `now` rather than the clock, so a chip left open past midnight moves with the day. An open
 * timed page whose range holds `now` reads "Now, until" its end, as its list row reads "Now".
 */
export function formatTriggerLabel(
  iso: string,
  endIso: string | null | undefined,
  isDone: boolean,
  now: Date
): { label: string; isOverdue: boolean; isNow: boolean } {
  const date = parseLocalISO(iso);
  const isAllDay = isAllDayIso(iso);
  const durationMinutes =
    !isAllDay && endIso && !isAllDayIso(endIso)
      ? Math.round((parseLocalISO(endIso).getTime() - parseLocalISO(iso).getTime()) / 60000)
      : null;
  const isAllDaySpan = isAllDay && endIso && isAllDayIso(endIso) && endIso > iso;
  const durationSuffix =
    durationMinutes && durationMinutes > 0 ? ` · ${formatDurationLabel(durationMinutes)}` : "";

  // Judged on the page's end, so a span still under way isn't overdue.
  const hasEnd = !!endIso && isAllDayIso(endIso) === isAllDay && endIso > iso;
  const endsAt = hasEnd ? parseLocalISO(endIso) : date;
  const isOverdue = !isDone && endsAt < startOfDay(now);

  const until = isDone ? null : nowUntil(iso, endIso, now);
  if (until) return { isNow: true, isOverdue: false, label: formatNowUntil(until, now) };

  // Multi-day all-day shows the explicit range, not Today/Tomorrow: a span isn't "today" and the
  // end date says more.
  if (isAllDaySpan) return { isNow: false, isOverdue, label: formatDateRange(iso, endIso, now) };

  const time = isAllDay
    ? ""
    : ` · ${formatClockTime(getHours(date), getMinutes(date))}${durationSuffix}`;
  if (isSameDay(date, now)) return { isNow: false, isOverdue, label: `Today${time}` };
  if (isSameDay(date, addDays(now, 1))) {
    return { isNow: false, isOverdue, label: `Tomorrow${time}` };
  }

  if (isAllDay) return { isNow: false, isOverdue, label: formatDayAndTime(date, null) };
  return {
    isNow: false,
    isOverdue,
    label: `${formatDayAndTime(date, { hour24: getHours(date), minute: getMinutes(date) })}${durationSuffix}`,
  };
}

/** A day named by its weekday first, so it needn't be worked out from the date: "Fri, Sep 18 ·
 *  4:00pm", or "Fri, Sep 18" with no time. */
export function formatDayAndTime(
  day: Date,
  time: { hour24: number; minute: number } | null
): string {
  const dayLabel = format(day, "EEE, MMM d");
  return time ? `${dayLabel} · ${formatClockTime(time.hour24, time.minute)}` : dayLabel;
}

export interface TimeSlot {
  idx: number;
  hour24: number;
  minute: number;
  label: string;
}

export const TIME_SLOTS: TimeSlot[] = Array.from({ length: 96 }, (_, idx) => {
  const hour24 = Math.floor(idx / 4);
  const minute = (idx % 4) * 15;
  return {
    hour24,
    idx,
    get label() {
      return formatClockTime(hour24, minute);
    },
    minute,
  };
});

export const DURATION_PRESETS = [
  { label: "15m", minutes: 15 },
  { label: "30m", minutes: 30 },
  { label: "1h", minutes: 60 },
  { label: "1.5h", minutes: 90 },
  { label: "2h", minutes: 120 },
] as const;

// "2d" is start plus one day.
export const DAYS_PRESETS = [
  { days: 2, label: "2d" },
  { days: 3, label: "3d" },
  { days: 5, label: "5d" },
  { days: 7, label: "1w" },
  { days: 14, label: "2w" },
] as const;

export function parseCustomTimeStr(input: string): { hour24: number; minute: number } | null {
  const normalized = input.trim().replace(/\s+/g, "");
  const match = normalized.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return null;

  let hours = parseInt(match[1] ?? "0");
  const minutes = match[2] !== undefined ? parseInt(match[2]) : 0;
  const period = match[3]?.toLowerCase();

  if (minutes < 0 || minutes > 59) return null;

  if (period === undefined) {
    if (hours < 0 || hours > 23) return null;
    return { hour24: hours, minute: minutes };
  }
  if (hours < 1 || hours > 12) return null;
  if (period === "pm" && hours !== 12) hours += 12;
  if (period === "am" && hours === 12) hours = 0;
  return { hour24: hours, minute: minutes };
}

// Plain numbers are minutes ("90"); units combine with or without spaces ("1h30m", "1 hour 30
// mins"). Hours: h/hr/hrs/hour/hours. Minutes: m/min/mins/minute/minutes.

const DURATION_HOUR_UNIT = "(?:hours|hour|hrs|hr|h)";
const DURATION_MIN_UNIT = "(?:minutes|minute|mins|min|m)";
const DURATION_RE = new RegExp(
  `^(?:(\\d+(?:\\.\\d+)?)\\s*${DURATION_HOUR_UNIT})?\\s*(?:(\\d+)\\s*${DURATION_MIN_UNIT})?$`
);

export function parseCustomDurationStr(input: string): number | null {
  const normalized = input.trim().toLowerCase();
  if (!normalized) return null;

  if (/^\d+(\.\d+)?$/.test(normalized)) {
    const n = parseFloat(normalized);
    return n > 0 ? Math.round(n) : null;
  }

  const match = normalized.match(DURATION_RE);
  if (!match || (match[1] === undefined && match[2] === undefined)) return null;

  const hours = match[1] !== undefined ? parseFloat(match[1]) : 0;
  const minutes = match[2] !== undefined ? parseInt(match[2]) : 0;
  const total = Math.round(hours * 60 + minutes);
  return total > 0 ? total : null;
}
