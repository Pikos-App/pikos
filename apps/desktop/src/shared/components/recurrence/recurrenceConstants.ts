import {
  buildRrule,
  type RecurrenceFreq,
  type RecurrenceOptions,
  type RecurrenceWeekday,
} from "@pikos/core";
import { getDaysInMonth } from "date-fns";

import { cn } from "@/lib/utils";
import { FIELD_CLASS } from "@/shared/components/field";

/** The repeat picker's one small field, for its interval and its count. */
export const RECURRENCE_FIELD_CLASS = cn(
  FIELD_CLASS,
  "h-[calc(22px*var(--ui-text-scale,1))] px-1 text-center tabular-nums"
);

export const FREQ_UNIT_LABELS: Record<RecurrenceFreq, { singular: string; plural: string }> = {
  DAILY: { plural: "Days", singular: "Day" },
  MONTHLY: { plural: "Months", singular: "Month" },
  WEEKLY: { plural: "Weeks", singular: "Week" },
  YEARLY: { plural: "Years", singular: "Year" },
};

export const WEEKDAYS: {
  value: RecurrenceWeekday;
  short: string;
  full: string;
  abbr: string;
}[] = [
  { abbr: "Mon", full: "Monday", short: "M", value: 0 },
  { abbr: "Tue", full: "Tuesday", short: "T", value: 1 },
  { abbr: "Wed", full: "Wednesday", short: "W", value: 2 },
  { abbr: "Thu", full: "Thursday", short: "T", value: 3 },
  { abbr: "Fri", full: "Friday", short: "F", value: 4 },
  { abbr: "Sat", full: "Saturday", short: "S", value: 5 },
  { abbr: "Sun", full: "Sunday", short: "S", value: 6 },
];

const MONTH_NAMES_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function jsDayToRrule(jsDay: number): RecurrenceWeekday {
  return ((jsDay + 6) % 7) as RecurrenceWeekday;
}

/**
 * The anchor's BYDAY ordinal: `2` for a second Tuesday, `-1` for a last one.
 *
 * An anchor in the final seven days of its month takes `-1` rather than its cardinal position:
 * that late it almost always means "month end", and a 5th-position rule would skip every month
 * holding only four of that weekday. The cost is a genuine "4th Monday" that is also the last,
 * which the preset can't author; its label says which reading it took.
 */
function byweekdayOrdinal(anchor: Date): number {
  const dayOfMonth = anchor.getDate();
  return dayOfMonth + 7 > getDaysInMonth(anchor) ? -1 : Math.ceil(dayOfMonth / 7);
}

function positionLabel(ordinal: number): string {
  return ordinal === -1 ? "last" : `${ordinal}${ordinalSuffix(ordinal)}`;
}

function ordinalSuffix(n: number): string {
  const rem10 = n % 10;
  const rem100 = n % 100;
  if (rem10 === 1 && rem100 !== 11) return "st";
  if (rem10 === 2 && rem100 !== 12) return "nd";
  if (rem10 === 3 && rem100 !== 13) return "rd";
  return "th";
}

export interface Preset {
  id: string;
  label: string;
  options: RecurrenceOptions;
}

/** Every pattern term, normalised for comparison. WKST defaults to Monday so an imported rule that
 * spells it out still matches a preset that omits it. */
function shapeKey(o: RecurrenceOptions): string {
  return JSON.stringify([
    o.freq,
    o.interval,
    o.byweekday ?? [],
    o.byweekdayOrdinals ?? [],
    o.bymonthday ?? [],
    o.bymonth ?? [],
    o.bysetpos ?? [],
    o.wkst ?? 0,
  ]);
}

/**
 * Shape-compare two RecurrenceOptions, ignoring end conditions. Every pattern term is compared: a
 * partial compare would let a richer rule ("monthly on the last day") light up the plain monthly
 * preset as active, and clicking it would flatten the rule.
 */
export function shapesMatch(a: RecurrenceOptions, b: RecurrenceOptions): boolean {
  return shapeKey(a) === shapeKey(b);
}

/**
 * The rule picking `preset` writes: its pattern, keeping the end `current` has. Null when
 * `current` already has the preset's pattern, since rewriting an identical rule makes the backend
 * recompute the series for nothing.
 */
export function presetRrule(preset: Preset, current: RecurrenceOptions | null): string | null {
  if (current && shapesMatch(current, preset.options)) return null;

  const next: RecurrenceOptions = { ...preset.options };
  if (current?.count != null) next.count = current.count;
  else if (current?.until) next.until = current.until;
  return buildRrule(next);
}

/** The phone's presets, named and ordered as its repeat menu names them. */
export function computePresets(anchor: Date): Preset[] {
  const weekday = jsDayToRrule(anchor.getDay());
  const weekdayName = WEEKDAYS[weekday]!.full;
  const dayOfMonth = anchor.getDate();
  const position = byweekdayOrdinal(anchor);
  const monthName = MONTH_NAMES_SHORT[anchor.getMonth()]!;
  return [
    { id: "daily", label: "Every day", options: { freq: "DAILY", interval: 1 } },
    {
      id: "weekdays",
      label: "Every weekday",
      options: { byweekday: [0, 1, 2, 3, 4], freq: "WEEKLY", interval: 1 },
    },
    {
      id: "weekly",
      label: `Every week on ${weekdayName}`,
      options: { byweekday: [weekday], freq: "WEEKLY", interval: 1 },
    },
    {
      id: "biweekly",
      label: `Every 2 weeks on ${weekdayName}`,
      options: { byweekday: [weekday], freq: "WEEKLY", interval: 2 },
    },
    {
      id: "monthly",
      label: `Every month on the ${dayOfMonth}${ordinalSuffix(dayOfMonth)}`,
      options: { freq: "MONTHLY", interval: 1 },
    },
    {
      id: "monthly-weekday",
      label: `Every month on the ${positionLabel(position)} ${weekdayName}`,
      options: {
        byweekday: [weekday],
        byweekdayOrdinals: [position],
        freq: "MONTHLY",
        interval: 1,
      },
    },
    {
      id: "yearly",
      label: `Every year on ${monthName} ${dayOfMonth}`,
      options: { freq: "YEARLY", interval: 1 },
    },
  ];
}
