import { dateKey, formatDateOnly, isTimedIso, parseLocalISO } from "@pikos/core";
import { addDays, differenceInCalendarDays } from "date-fns";

/**
 * Where a series' head goes when one of its later dates is moved with All dates: the head moves
 * by as many days as the date did and takes the new time, so dragging Wednesday's 9:00 standup to
 * Thursday at 10:00 starts the series a day later at 10:00. Days are counted on the calendar, not
 * in hours, so a move across a clock change keeps its wall-clock time.
 */
export function seriesMoveFromOccurrence(
  headStart: string,
  originalDate: string,
  start: string,
  end?: string
): { start: string; end?: string } {
  const dayShift = differenceInCalendarDays(
    parseLocalISO(dateKey(start)),
    parseLocalISO(originalDate)
  );
  const headDay = addDays(parseLocalISO(dateKey(headStart)), dayShift);
  const nextStart = withTimeOf(start, headDay);

  if (end === undefined) return { start: nextStart };

  const endDay = addDays(
    headDay,
    differenceInCalendarDays(parseLocalISO(dateKey(end)), parseLocalISO(dateKey(start)))
  );

  return { end: withTimeOf(end, endDay), start: nextStart };
}

function withTimeOf(iso: string, day: Date): string {
  const date = formatDateOnly(day);
  return isTimedIso(iso) ? `${date}${iso.slice(10)}` : date;
}
