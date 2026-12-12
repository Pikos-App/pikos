import type { PageSummary } from "@pikos/core";
import { isAllDayIso, isDone, parseLocalISO } from "@pikos/core";
import { format } from "date-fns";

/** How a calendar column, block or bar speaks its day, e.g. "Tuesday November 3". */
export const SPOKEN_DAY_FORMAT = "EEEE MMMM d";

/**
 * The name a screen reader and Voice Control give a block: title first so a person can say what
 * they see, then its time as drawn and its day, then "done", which the block shows only by fading.
 */
function blockLabel(page: PageSummary, when: string): string {
  const title = page.title || "Untitled";
  const doneSuffix = isDone(page) ? ", done" : "";

  return `${title}, ${when}${doneSuffix}`;
}

export function timedBlockLabel(page: PageSummary, start: Date, timeLabel: string): string {
  return blockLabel(page, `${timeLabel}, ${format(start, SPOKEN_DAY_FORMAT)}`);
}

export function allDayBarLabel(page: PageSummary): string {
  const startDay = page.scheduledStart;
  if (startDay == null) return blockLabel(page, "all day");

  const endDay =
    page.scheduledEnd != null && isAllDayIso(page.scheduledEnd) ? page.scheduledEnd : startDay;
  const firstDay = format(parseLocalISO(startDay), SPOKEN_DAY_FORMAT);
  const spansDays = endDay > startDay;
  const days = spansDays
    ? `${firstDay} to ${format(parseLocalISO(endDay), SPOKEN_DAY_FORMAT)}`
    : firstDay;

  return blockLabel(page, `all day, ${days}`);
}
