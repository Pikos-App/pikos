// The write half of "Move to today", shared by the Overdue header and a row's own Today, so the
// phrase means one thing wherever it is offered. core's `planMoveOverdueToToday` decides what
// moves and where. A plain page takes its new date; a repeating page comes along with its series
// caught up (`catchUpSeries`). Writes are awaited one at a time: each also reads the page's
// schedule rows back, and concurrent readers are the WAL contention the bulk status toggle had to
// serialise away.

import type { OverdueMove } from "@pikos/core";

import { usePages } from "@/shared/context/PagesContext";
import { createLogger } from "@/shared/logger";

const log = createLogger("moveToToday");

type Undo = () => Promise<void>;

export function useMoveToToday() {
  const { catchUpSeries, scheduleOnce } = usePages();

  async function moveOne(move: OverdueMove): Promise<Undo | null> {
    if (move.isRecurring) return catchUpSeries(move);

    await scheduleOnce(move.pageId, move.start, move.end);
    return () => scheduleOnce(move.pageId, move.previousStart, move.previousEnd);
  }

  async function apply(moves: OverdueMove[]): Promise<Undo[]> {
    const undos: Undo[] = [];
    for (const move of moves) {
      try {
        const undo = await moveOne(move);
        if (undo) undos.push(undo);
      } catch (err) {
        // The write already rolled this page back and surfaced the error state; keep going so
        // one locked row can't strand the rest.
        log.error(`moving page ${move.pageId} to today failed`, err);
      }
    }

    return undos;
  }

  async function undoAll(applied: Promise<Undo[]>): Promise<void> {
    for (const undo of await applied) {
      try {
        await undo();
      } catch (err) {
        log.error("putting a page back while undoing Move to today failed", err);
      }
    }
  }

  /** Starts the writes and returns the toast's Undo, which waits for them and puts back each
   *  page that moved. */
  function moveToToday(moves: OverdueMove[]): () => void {
    const applied = apply(moves);
    return () => void undoAll(applied);
  }

  return { moveToToday };
}
