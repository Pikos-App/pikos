// Plans the Overdue section's "Move to today". A synced mirror (`scheduleLocked`) stays put: the
// reconciler owns its schedule, and the backend rejects the write.
//
// Everything else shifts by whole days, so it keeps its wall-clock shape: a 9:00-10:00 from
// last week is 9:00-10:00 today, and an all-day span keeps its length. A repeating page moves
// only its overdue date, which leaves the series as a page of its own.

import { addDays, differenceInCalendarDays } from "date-fns";

import type { PageSummary } from "../types";
import {
  dateKey,
  formatDateOnly,
  formatLocalISO,
  isAllDayIso,
  localToday,
  parseLocalISO,
} from "../utils/dates";

export interface OverdueMove {
  pageId: string;
  /** Where the page lands. */
  start: string;
  end: string | undefined;
  /** What it was, for undo. */
  previousStart: string;
  previousEnd: string | undefined;
  /**
   * Only `previousStart`'s date moves, through the one-date write. Undo leaves it: the date
   * became a page of its own, which putting back would delete.
   */
  isRecurring: boolean;
}

export interface OverdueMovePlan {
  moves: OverdueMove[];
  /** Left in place, per the module note. */
  syncedKept: number;
}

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

function countPages(count: number): string {
  return `${count} ${count === 1 ? "page" : "pages"}`;
}

/** Toast copy: what moved, then what stayed and why ("Moved 4 pages to today. Left 2 pages set by a synced calendar"). */
export function moveOverdueToTodayLabel(plan: OverdueMovePlan): string {
  const moved =
    plan.moves.length === 0 ? "Nothing to move" : `Moved ${countPages(plan.moves.length)} to today`;

  if (plan.syncedKept === 0) return moved;

  return `${moved}. Left ${countPages(plan.syncedKept)} set by a synced calendar`;
}
