// "Move to today" on the Today view's Overdue header, written through `useMoveToToday`. Undo puts
// back every page that moved, under one toast id. There is no confirmation: a move is reversible,
// cheap and visible.

import type { PageSummary } from "@pikos/core";
import { moveOverdueToTodayLabel, planMoveOverdueToToday } from "@pikos/core";

import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useMoveToToday } from "@/shared/hooks/useMoveToToday";

export function useMoveOverdueToToday() {
  const { moveToToday } = useMoveToToday();
  const { requestUndoableAction, showNotice } = useUndoDelete();

  function moveOverdueToToday(overduePages: PageSummary[]): void {
    const plan = planMoveOverdueToToday(overduePages);
    const label = moveOverdueToTodayLabel(plan);

    if (plan.moves.length === 0) {
      showNotice(label);
      return;
    }

    const undo = moveToToday(plan.moves);
    // Random id, not a page id: the toast is about the batch, and a second move
    // must never be deduplicated against the first one's still-pending entry.
    requestUndoableAction(`move-overdue:${crypto.randomUUID()}`, label, undo);
  }

  return { moveOverdueToToday };
}
