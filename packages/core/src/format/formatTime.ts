import { getHours, getMinutes } from "date-fns";

let is24Hour = false;

/**
 * Which clock every time below is written in. The app sets it once from the device's own setting
 * before the first render, so a label worked out as a module loads would miss it.
 */
export function setClockIs24Hour(value: boolean): void {
  is24Hour = value;
}

/**
 * The one way Pikos writes a clock time: `9:00am`, `3:30pm`, minutes always shown and the period
 * lowercase, or `09:00`, `15:30` on a 24-hour device. Any new time surface routes through here.
 * The calendar grid alone uses `formatGridTime`, since an hour gridline and a narrow week-view
 * block have no room for `:00` beside a period.
 */
export function formatClockTime(hour: number, minute: number): string {
  const minutes = String(minute).padStart(2, "0");
  if (is24Hour) return `${String(hour).padStart(2, "0")}:${minutes}`;

  const h = hour % 12 || 12;
  const period = hour < 12 ? "am" : "pm";
  return `${h}:${minutes}${period}`;
}

/**
 * A time for the calendar grid only (`formatClockTime` for everything else): no leading zero on
 * the hour and no `:mm` on the hour (`9 AM`). `{ period: false }` drops AM/PM when an adjacent
 * label implies it in a range. On a 24-hour device it is `formatClockTime`'s `09:00`, since a
 * bare `9` doesn't read as a time.
 */
export function formatGridTime(date: Date, opts: { period?: boolean } = {}): string {
  const includePeriod = opts.period !== false;
  return formatGridTimeParts(getHours(date), getMinutes(date), includePeriod);
}

/** `formatGridTime` from `{ hour, minute }` integers. */
export function formatGridTimeParts(hour: number, minute: number, includePeriod = true): string {
  if (is24Hour) return formatClockTime(hour, minute);

  const h = hour % 12 || 12;
  const minStr = minute === 0 ? "" : `:${String(minute).padStart(2, "0")}`;
  if (!includePeriod) return `${h}${minStr}`;
  const period = hour < 12 ? "AM" : "PM";
  return `${h}${minStr} ${period}`;
}
