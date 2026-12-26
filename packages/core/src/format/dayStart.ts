import { isAllDayIso, parseLocalISO } from "../utils/dates";
import { formatCompactTime } from "./pageDateLabel";

/**
 * The words that name the page a day starts with, shared by the finished day's "Tomorrow starts
 * with" and the morning summary so the day opens and closes in one voice. The scheduler's copy in
 * `pikos-core` is graded against these through the parity corpus.
 */
export function namePageAndTime(title: string, start: string): string {
  const name = title || "Untitled";
  const time = isAllDayIso(start) ? "" : ` at ${formatCompactTime(parseLocalISO(start))}`;

  return `${name}${time}`;
}

/** ", and 3 more" after the first of `total` pages, or nothing when it is the only one. */
export function andMore(total: number): string {
  return total > 1 ? `, and ${total - 1} more` : "";
}
