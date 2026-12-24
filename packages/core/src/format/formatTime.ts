import { format, getHours, getMinutes } from "date-fns";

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
 * lowercase, or `09:00`, `15:30` on a 24-hour device. Any new time surface routes through here,
 * except the calendar's hour lines and block ranges, which have no room for `:00` and write the
 * same clock shorter through `formatHourLine` and `formatTimeRange`.
 */
export function formatClockTime(hour: number, minute: number): string {
  const minutes = String(minute).padStart(2, "0");
  if (is24Hour) return `${String(hour).padStart(2, "0")}:${minutes}`;

  return `${hour % 12 || 12}:${minutes}${periodOf(hour)}`;
}

/**
 * A calendar hour line: `11am`, or `11` on a 24-hour device, with no `:00` since the line marks
 * the hour. The 24-hour hour keeps its leading zero (`09`), as the system's own hour labels do.
 */
export function formatHourLine(hour: number): string {
  if (is24Hour) return String(hour).padStart(2, "0");

  return `${hour % 12 || 12}${periodOf(hour)}`;
}

/**
 * A calendar block's range: `9–10:30am` when both ends share a period, `11:30am–1pm` when they
 * don't, and `11:00–12:30` on a 24-hour device. The en dash is unspaced so a range fits a narrow
 * week-view block whole. A range with no length is a single time.
 */
export function formatTimeRange(start: Date, end: Date): string {
  if (end.getTime() === start.getTime()) return formatRangeEnd(start, true);

  const sharesPeriod = periodOf(getHours(start)) === periodOf(getHours(end));
  return `${formatRangeEnd(start, !sharesPeriod)}–${formatRangeEnd(end, true)}`;
}

/**
 * `10am Tue – 5pm Thu`, for the first segment of a timed page that spans two or more midnights:
 * the day on each end saves counting columns. The dash is spaced because each end is two words.
 */
export function formatMultiDayTimeRange(start: Date, end: Date): string {
  const withDay = (date: Date) => `${formatRangeEnd(date, true)} ${format(date, "EEE")}`;
  return `${withDay(start)} – ${withDay(end)}`;
}

/** One end of a calendar range: `formatClockTime` less `:00` on the hour, and on a 24-hour device
 *  `formatClockTime` itself, since a bare `11` beside `12:30` doesn't read as a time. */
function formatRangeEnd(date: Date, withPeriod: boolean): string {
  const hour = getHours(date);
  const minute = getMinutes(date);
  if (is24Hour) return formatClockTime(hour, minute);

  const minutes = minute === 0 ? "" : `:${String(minute).padStart(2, "0")}`;
  return `${hour % 12 || 12}${minutes}${withPeriod ? periodOf(hour) : ""}`;
}

function periodOf(hour: number): "am" | "pm" {
  return hour < 12 ? "am" : "pm";
}
