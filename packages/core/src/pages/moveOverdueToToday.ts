// Plans the Overdue section's "Move to today". A synced mirror (`scheduleLocked`) stays put: the
// reconciler owns its schedule, and the backend rejects the write.
//
// Everything else shifts by whole days, so it keeps its wall-clock shape: a 9:00-10:00 from
// last week is 9:00-10:00 today, and an all-day span keeps its length. A repeating page comes
// along with its series caught up to today, as `planSeriesCatchUp` says.

import { addDays, differenceInCalendarDays, subMilliseconds } from "date-fns";

import type { PageRecurrenceRule, PageSummary } from "../types";
import {
  dateKey,
  formatDateOnly,
  formatLocalISO,
  isAllDayIso,
  localToday,
  parseLocalISO,
} from "../utils/dates";
import { missedOccurrencesBetween } from "../utils/recurrence";

export interface OverdueMove {
  pageId: string;
  /** Where the page lands. */
  start: string;
  end: string | undefined;
  /** What it was, for undo. */
  previousStart: string;
  previousEnd: string | undefined;
  /** Its series is caught up rather than its date written: see `planSeriesCatchUp`. */
  isRecurring: boolean;
}

export interface OverdueMovePlan {
  moves: OverdueMove[];
  /** Left in place, per the module note. */
  syncedKept: number;
}

/**
 * How Move to today takes a repeating page along: the page lands on today and the series skips
 * every other date it missed, so nothing of it is left in Overdue, Today shows it once, and the
 * series goes on from its first date after today.
 */
export interface SeriesCatchUp {
  /**
   * The series has an open date today, so skipping the dates before it lands the page there
   * with no copy made. Otherwise the overdue date moves to today as a copy of the page, the way
   * one moved date does, and the series resumes at its next date.
   */
  landsOnSeriesDate: boolean;
  /** Open dates before today, bar a date the copy takes, for the skip-set. */
  skipDates: string[];
}

type CatchUpHead = Pick<
  PageSummary,
  "completedOccurrences" | "scheduledStart" | "skippedOccurrences" | "syncedSince"
>;
type CatchUpRule = Pick<PageRecurrenceRule, "rrule" | "rruleExdates" | "scheduledStart">;

/** Shifts an ISO schedule string by whole days. `addDays`, not a ms offset, so the wall-clock time survives DST. */
function shiftByDays(iso: string, days: number): string {
  const shifted = addDays(parseLocalISO(iso), days);
  return isAllDayIso(iso) ? formatDateOnly(shifted) : formatLocalISO(shifted);
}

/**
 * Plans the move for the pages in the Overdue section. A page already dated today is neither
 * moved nor counted as kept: reporting it as "left" would read as a refusal.
 */
export function planMoveOverdueToToday(
  pages: PageSummary[],
  todayStr: string = localToday()
): OverdueMovePlan {
  const today = parseLocalISO(todayStr);
  const moves: OverdueMove[] = [];
  let syncedKept = 0;

  for (const page of pages) {
    const start = page.scheduledStart;
    if (!start) continue;
    if (page.scheduleLocked) {
      syncedKept++;
      continue;
    }

    const shift = differenceInCalendarDays(today, parseLocalISO(dateKey(start)));
    if (shift <= 0) continue;

    moves.push({
      end: page.scheduledEnd ? shiftByDays(page.scheduledEnd, shift) : undefined,
      isRecurring: page.isRecurring,
      pageId: page.id,
      previousEnd: page.scheduledEnd ?? undefined,
      previousStart: start,
      start: shiftByDays(start, shift),
    });
  }

  return { moves, syncedKept };
}

/**
 * The open dates of an overdue series from its head through today, read as the gap dialog reads
 * them: rule exclusions, completed and skipped dates, and the moved dates of a synced-origin
 * series (`movedDates`, which only the caller can list) are already out, and so is anything
 * before a synced series was connected.
 */
export function planSeriesCatchUp(
  head: CatchUpHead,
  rule: CatchUpRule,
  todayStr: string = localToday(),
  movedDates: readonly string[] = []
): SeriesCatchUp {
  if (!head.scheduledStart) return { landsOnSeriesDate: false, skipDates: [] };

  const headDay = dateKey(head.scheduledStart);
  const excluded = [
    ...rule.rruleExdates,
    ...Object.keys(head.completedOccurrences ?? {}),
    ...(head.skippedOccurrences ?? []),
    ...movedDates,
  ].map(dateKey);
  const floor = head.syncedSince ? dateKey(head.syncedSince) : null;
  const open = missedOccurrencesBetween(
    rule.rrule,
    rule.scheduledStart,
    subMilliseconds(parseLocalISO(headDay), 1),
    addDays(parseLocalISO(todayStr), 1),
    excluded
  ).filter((date) => !floor || date >= floor);

  const landsOnSeriesDate = open.includes(todayStr);
  const skipDates = open.filter(
    (date) => date < todayStr && (landsOnSeriesDate || date !== headDay)
  );

  return { landsOnSeriesDate, skipDates };
}

function countPages(count: number, kind = ""): string {
  return `${count} ${kind}${count === 1 ? "page" : "pages"}`;
}

function movedSentence(moves: OverdueMove[]): string {
  if (moves.length === 0) return "Nothing to move";

  const repeating = moves.filter((m) => m.isRecurring).length;
  if (repeating === 0) return `Moved ${countPages(moves.length)} to today`;
  if (repeating === moves.length) return `Moved ${countPages(repeating, "repeating ")} to today`;

  return `Moved ${countPages(moves.length)} to today, including ${countPages(repeating, "repeating ")}`;
}

/** Toast copy: what moved, saying a repeating page came along, then what stayed and why
 *  ("Moved 4 pages to today, including 1 repeating page. Left 2 pages set by a synced calendar"). */
export function moveOverdueToTodayLabel(plan: OverdueMovePlan): string {
  const moved = movedSentence(plan.moves);

  if (plan.syncedKept === 0) return moved;

  return `${moved}. Left ${countPages(plan.syncedKept)} set by a synced calendar`;
}
