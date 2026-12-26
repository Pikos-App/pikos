import { isAllDayIso, parseCustomTimeStr, parseInput, parseLocalISO } from "@pikos/core";
import { getHours, getMinutes, startOfDay } from "date-fns";

export interface TypedDate {
  day: Date;
  time: { hour24: number; minute: number } | null;
}

/** What the date picker's typed line means. A bare time lands on `pickedDay`; anything else is
 *  read as Quick Add reads a date, so "fri 3pm" moves the day and the time together, as the
 *  phone's typed line does. Null when the words name no date. */
export function readTypedDate(typed: string, pickedDay: Date, now: Date): TypedDate | null {
  const words = typed.trim();
  if (!words) return null;

  const time = parseCustomTimeStr(words);
  if (time) return { day: pickedDay, time };

  const parsed = parseInput(words, now);
  const start =
    parsed.type === "finite" ? parsed.inputs[0]?.scheduledStart : parsed.input.scheduledStart;
  if (!start) return null;

  const date = parseLocalISO(start);
  if (isAllDayIso(start)) return { day: startOfDay(date), time: null };
  return { day: startOfDay(date), time: { hour24: getHours(date), minute: getMinutes(date) } };
}
