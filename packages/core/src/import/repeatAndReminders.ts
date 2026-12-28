import type { PageStatus } from "../types";
import { isOpen } from "../utils/page";
import { parseRrule } from "../utils/recurrence";

/**
 * Parse an ISO 8601 duration offset to minutes before (>= 0), or null if unparseable.
 * TickTick writes reminders as `PT0S` (on time) or negative offsets like `-PT5M`, `-P1D`.
 */
export function parseDurationToMinutes(duration: string): number | null {
  const trimmed = duration.trim();
  if (!trimmed) return null;

  const normalized = trimmed.startsWith("-") ? trimmed.slice(1) : trimmed;

  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(normalized);
  if (!match) return null;

  const days = Number(match[1] ?? 0);
  const hours = Number(match[2] ?? 0);
  const minutes = Number(match[3] ?? 0);
  const seconds = Number(match[4] ?? 0);

  return days * 1440 + hours * 60 + minutes + Math.round(seconds / 60);
}

/** The lead times in a reminder value, which may hold several separated by commas or semicolons. */
export function parseReminders(raw: string): number[] {
  return raw
    .split(/[,;]/)
    .map(parseDurationToMinutes)
    .filter((minutes): minutes is number => minutes !== null);
}

/**
 * The rule a page repeats by, or why it had to be dropped. A closed page is a past occurrence, so
 * its rule goes silently and it stays a one-off record.
 */
export function readRepeat(
  raw: string,
  page: { scheduledStart: string | null; status: PageStatus }
): { problem: string | null; rrule: string | null } {
  const rrule = raw.replace(/^RRULE:/i, "").trim();
  if (!rrule || !isOpen(page)) return { problem: null, rrule: null };

  if (!page.scheduledStart) {
    return { problem: "a repeat rule but no start or due date: rule dropped", rrule: null };
  }

  if (!parseRrule(rrule)) {
    return { problem: `a repeat rule Pikos can’t read (${rrule}): rule dropped`, rrule: null };
  }

  return { problem: null, rrule };
}
