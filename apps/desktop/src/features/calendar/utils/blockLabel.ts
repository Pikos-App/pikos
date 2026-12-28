import type { PageRecurrenceRule, PageSummary, VirtualOccurrence } from "@pikos/core";
import { isAllDayIso, isOpen, parseLocalISO, rruleToShortLabel } from "@pikos/core";
import { format } from "date-fns";

/** How a calendar column, block or bar speaks its day, e.g. "Tuesday November 3". */
export const SPOKEN_DAY_FORMAT = "EEEE MMMM d";

/**
 * How a block says its page repeats, as "repeats daily", or null for a page that doesn't. Only
 * some blocks draw a repeat mark, and none to a screen reader, so the label is where it's heard.
 */
export function repeatsPhrase(page: PageSummary, rules: PageRecurrenceRule[]): string | null {
  if (!page.isRecurring) return null;

  const ruleId = "ruleId" in page ? (page as VirtualOccurrence).ruleId : null;
  const rule = rules.find((r) => (ruleId ? r.id === ruleId : r.pageId === page.id));
  if (!rule) return "repeats";

  return cadencePhrase(rule.rrule);
}

export function cadencePhrase(rrule: string): string {
  const cadence = rruleToShortLabel(rrule);
  return `repeats ${cadence.charAt(0).toLowerCase()}${cadence.slice(1)}`;
}

/**
 * The name a screen reader and Voice Control give a block: title first so a person can say what
 * they see, then its time as drawn and its day, whether it repeats, then "done" or
 * "skipped", which the block shows only by fading and a mark.
 */
function blockLabel(page: PageSummary, when: string, repeats: string | null): string {
  const title = page.title || "Untitled";
  const repeatsSuffix = repeats ? `, ${repeats}` : "";
  const closedSuffix = isOpen(page) ? "" : `, ${page.status}`;

  return `${title}, ${when}${repeatsSuffix}${closedSuffix}`;
}

export function timedBlockLabel(
  page: PageSummary,
  start: Date,
  timeLabel: string,
  repeats: string | null
): string {
  return blockLabel(page, `${timeLabel}, ${format(start, SPOKEN_DAY_FORMAT)}`, repeats);
}

export function allDayBarLabel(page: PageSummary, repeats: string | null): string {
  const startDay = page.scheduledStart;
  if (startDay == null) return blockLabel(page, "all day", repeats);

  const endDay =
    page.scheduledEnd != null && isAllDayIso(page.scheduledEnd) ? page.scheduledEnd : startDay;
  const firstDay = format(parseLocalISO(startDay), SPOKEN_DAY_FORMAT);
  const spansDays = endDay > startDay;
  const days = spansDays
    ? `${firstDay} to ${format(parseLocalISO(endDay), SPOKEN_DAY_FORMAT)}`
    : firstDay;

  return blockLabel(page, `all day, ${days}`, repeats);
}
