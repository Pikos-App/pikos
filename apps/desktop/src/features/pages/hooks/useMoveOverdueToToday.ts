// "Move to today" on the Today view's Overdue header. core's `planMoveOverdueToToday` owns the
// shift and exclusions; this is the write half, run through the same `moveToDate` as a row's own
// Today, so a repeating page moves its one date and rollback matches. Writes are awaited one at a
// time: each also reads the page's schedule rows back, and concurrent readers are the WAL contention
// the bulk status toggle had to serialise away.
//
// Undo writes the plan's previous start/end back under one toast id, for the pages that aren't
// repeating (see `OverdueMove.isRecurring`). There is no confirmation: a move is reversible, cheap
// and visible.

import type { OverdueMove, PageSummary } from "@pikos/core";
import { moveOverdueToTodayLabel, planMoveOverdueToToday } from "@pikos/core";

import { usePages } from "@/shared/context/PagesContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { createLogger } from "@/shared/logger";

const log = createLogger("moveOverdueToToday");

export function useMoveOverdueToToday() {
  const { moveToDate, scheduleOnce } = usePages();
  const { requestUndoableAction, showNotice } = useUndoDelete();

  async function apply(moves: OverdueMove[]): Promise<void> {
    for (const move of moves) {
      try {
        await moveToDate(move.pageId, move.start, move.end);
      } catch (err) {
        // The write already rolled this page back and surfaced the error
        // state; keep going so one locked row can't strand the rest.
        log.error(`moveToDate(${move.pageId}) failed during bulk move`, err);
      }
    }
  }

  async function undo(moves: OverdueMove[]): Promise<void> {
    for (const move of moves) {
      try {
        await scheduleOnce(move.pageId, move.previousStart, move.previousEnd);
      } catch (err) {
        log.error(`scheduleOnce(${move.pageId}) failed while undoing a bulk move`, err);
      }
    }
  }

  function moveOverdueToToday(overduePages: PageSummary[]): void {
    const plan = planMoveOverdueToToday(overduePages);
    const label = moveOverdueToTodayLabel(plan);
    const undoable = plan.moves.filter((m) => !m.isRecurring);

    if (plan.moves.length > 0) void apply(plan.moves);

    if (undoable.length === 0) {
      showNotice(label);
      return;
    }

    // Random id, not a page id: the toast is about the batch, and a second move
    // must never be deduplicated against the first one's still-pending entry.
    requestUndoableAction(`move-overdue:${crypto.randomUUID()}`, label, () => void undo(undoable));
  }

  return { moveOverdueToToday };
}
