import { format } from "date-fns";

import { andMore, namePageAndTime } from "./dayStart";

/** The first open timed page still ahead on the summary's day. */
export interface MorningFirst {
  title: string;
  start: string;
}

/**
 * The daily summary notification's words. The Mac's scheduler sends it from Rust; this is the
 * reference its copy in `pikos-core` is graded against. Null when there is nothing to say, which
 * the scheduler reads as no notification.
 */
export function morningSummary(
  day: Date,
  first: MorningFirst | null,
  total: number,
  overdue: number
): { title: string; body: string } | null {
  const isEmpty = total === 0 && overdue === 0;
  if (isEmpty) return null;

  const pages = total === 1 ? "1 page" : `${total} pages`;
  const today = first
    ? `${namePageAndTime(first.title, first.start)}${total > 1 ? " first" : ""}${andMore(total)}.`
    : total > 0
      ? `${pages} today.`
      : "";
  const late = overdue > 0 ? `${overdue} overdue.` : "";

  return {
    body: [today, late].filter(Boolean).join(" "),
    title: format(day, "EEEE, MMMM d"),
  };
}
