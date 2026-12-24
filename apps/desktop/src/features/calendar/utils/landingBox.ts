import type { CollapseGeometry } from "@pikos/core";
import { isAllDayIso, mapDateToY, parseLocalISO } from "@pikos/core";
import { isSameDay } from "date-fns";

export interface LandingBox {
  dayIndex: number;
  top: number;
  height: number;
}

/** Where a timed page from `start` to `end` sits on the week: as tall as its time, or a compact
 *  block with no end. Null for a day off the week or a page with no time. */
export function landingBox(
  start: string,
  end: string | null,
  days: Date[],
  geometry: CollapseGeometry,
  compactHeight: number
): LandingBox | null {
  if (isAllDayIso(start)) return null;

  const startsAt = parseLocalISO(start);
  const dayIndex = days.findIndex((day) => isSameDay(day, startsAt));
  if (dayIndex === -1) return null;

  const top = mapDateToY(startsAt, geometry);
  const endsSameDay = end !== null && !isAllDayIso(end) && isSameDay(parseLocalISO(end), startsAt);
  const bottom = endsSameDay ? mapDateToY(parseLocalISO(end), geometry) : top;
  return { dayIndex, height: Math.max(bottom - top, compactHeight), top };
}
