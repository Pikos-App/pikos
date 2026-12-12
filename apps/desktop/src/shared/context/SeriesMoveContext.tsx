// Every place on the Mac that changes a page's date or time goes through here, so a repeating
// page asks the same question in the same words wherever it is moved: This date moves
// that one date and the series goes on from its next one, This and following ends the series
// there and starts a copy of it from the moved date, All dates moves the series' start and
// time. A plain page moves at once.

import { dateKey, type PageRecurrenceRule, type PageSummary } from "@pikos/core";
import { createContext, type ReactNode, useContext, useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { usePages } from "@/shared/context/PagesContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { postNotice } from "@/shared/events/noticeBus";
import { createLogger } from "@/shared/logger";
import { quoteTitle } from "@/shared/utils/quoteTitle";
import { seriesMoveFromOccurrence } from "@/shared/utils/seriesMoveFromOccurrence";
import { usePageLookup } from "@/shared/viewCache/useHeldPages";

const log = createLogger("SeriesMove");

export interface DateMove {
  pageId: string;
  start: string;
  end?: string | undefined;
}

/** A later date of a series, which shares the head's id and is named by the day it falls on. */
export interface OccurrenceMove extends DateMove {
  ruleId: string;
  originalDate: string;
}

interface PendingMove {
  title: string;
  description: string;
  thisDate: () => void;
  /** Absent where splitting has nothing to keep or isn't Pikos's to do. */
  thisAndFollowing?: (() => void) | undefined;
  allDates: () => void;
}

/** A split keeps the dates before it, so it needs some: a series made in Pikos, moved from and to
 *  a day after its first. A calendar's series splits in the calendar. */
function canSplit(
  page: PageSummary | undefined,
  rule: PageRecurrenceRule,
  originalDate: string,
  start: string
): boolean {
  const firstDay = dateKey(rule.scheduledStart);
  const isNative = page !== undefined && !page.syncState;

  return isNative && originalDate > firstDay && dateKey(start) > firstDay;
}

export interface SeriesMoveContextValue {
  /** Pages put on new dates by one gesture. However many repeat, the question is asked once. */
  moveDates: (moves: DateMove[]) => void;
  /** `moveDates` for a drag, which is easy to let go in the wrong place, so the plain pages it
   *  moved offer Undo. A repeating page's moved date became a page of its own, which no write
   *  folds back into its series, so it has none. */
  dropDates: (moves: DateMove[]) => void;
  moveOccurrence: (move: OccurrenceMove) => void;
}

const SeriesMoveContext = createContext<SeriesMoveContextValue | null>(null);

export function useSeriesMove(): SeriesMoveContextValue {
  const ctx = useContext(SeriesMoveContext);
  if (!ctx) throw new Error("useSeriesMove must be used inside a SeriesMoveProvider");
  return ctx;
}

export function SeriesMoveProvider({ children }: { children: ReactNode }) {
  const {
    clearSchedule,
    moveToDate,
    recurrenceRules,
    rescheduleVirtualOccurrence,
    scheduleOnce,
    splitSeries,
  } = usePages();
  const { requestUndoableAction } = useUndoDelete();
  const lookup = usePageLookup();
  const [pending, setPending] = useState<PendingMove | null>(null);

  async function restoreDates(pages: PageSummary[]): Promise<void> {
    for (const page of pages) {
      try {
        if (!page.scheduledStart) await clearSchedule(page.id);
        else await scheduleOnce(page.id, page.scheduledStart, page.scheduledEnd ?? undefined);
      } catch (err) {
        log.error(`putting page ${page.id} back on its date while undoing a drop failed`, err);
      }
    }
  }

  function dropDates(moves: DateMove[]): void {
    const plain = moves
      .filter((move) => !recurrenceRules.some((r) => r.pageId === move.pageId))
      .flatMap((move) => lookup(move.pageId) ?? []);

    moveDates(moves);

    if (plain.length === 0) return;

    const [only] = plain;
    const label =
      only && plain.length === 1
        ? `Moved ${quoteTitle(only.title)}`
        : `Moved ${plain.length} pages`;
    requestUndoableAction(`drop:${crypto.randomUUID()}`, label, () => void restoreDates(plain));
  }

  function moveDates(moves: DateMove[]): void {
    const repeats = (move: DateMove) => recurrenceRules.some((r) => r.pageId === move.pageId);
    const repeating = moves.filter(repeats);

    for (const move of moves) {
      if (!repeats(move)) void scheduleOnce(move.pageId, move.start, move.end);
    }

    if (repeating.length === 0) return;

    const single = repeating.length === 1 ? repeating[0] : undefined;
    const splits = repeating.flatMap((m) => {
      const page = lookup(m.pageId);
      const rule = recurrenceRules.find((r) => r.pageId === m.pageId);
      const originalDate = page?.scheduledStart ? dateKey(page.scheduledStart) : "";
      const splittable = rule !== undefined && canSplit(page, rule, originalDate, m.start);

      return splittable ? [{ ...m, originalDate, ruleId: rule.id }] : [];
    });
    const everyOneSplits = splits.length === repeating.length;

    setPending({
      allDates: () => {
        for (const m of repeating) void scheduleOnce(m.pageId, m.start, m.end);
      },
      description: single
        ? everyOneSplits
          ? "It repeats. Move just this date, this and the dates after it, or every date it has."
          : "It repeats. Move just this date, or every date it has."
        : everyOneSplits
          ? "They repeat. Move just these dates, these and the dates after them, or every date each one has."
          : "They repeat. Move just these dates, or every date each one has.",
      thisAndFollowing: everyOneSplits
        ? () => {
            for (const s of splits) void splitSeries(s.ruleId, s.originalDate, s.start, s.end);
          }
        : undefined,
      thisDate: () => {
        for (const m of repeating) void moveToDate(m.pageId, m.start, m.end);
      },
      title: single
        ? `Move ${quoteTitle(lookup(single.pageId)?.title ?? "")}?`
        : `Move ${repeating.length} repeating pages?`,
    });
  }

  function moveOccurrence(move: OccurrenceMove): void {
    const head = lookup(move.pageId);
    const headStart = head?.scheduledStart;
    const rule = recurrenceRules.find((r) => r.id === move.ruleId);
    const splittable = rule !== undefined && canSplit(head, rule, move.originalDate, move.start);

    setPending({
      allDates: () => {
        if (!headStart) {
          log.error(`moving every date of page ${move.pageId} failed: its first date isn't loaded`);
          postNotice("Couldn't move every date, since the series' first date isn't loaded.");
          return;
        }

        const next = seriesMoveFromOccurrence(headStart, move.originalDate, move.start, move.end);
        void scheduleOnce(move.pageId, next.start, next.end);
      },
      description: splittable
        ? "It repeats. Move just this date, this and the dates after it, or every date it has."
        : "It repeats. Move just this date, or every date it has.",
      thisAndFollowing: splittable
        ? () => void splitSeries(move.ruleId, move.originalDate, move.start, move.end)
        : undefined,
      thisDate: () => {
        void rescheduleVirtualOccurrence(move.ruleId, move.originalDate, move.start, move.end);
      },
      title: `Move ${quoteTitle(head?.title ?? "")}?`,
    });
  }

  function answer(choice: "thisDate" | "thisAndFollowing" | "allDates"): void {
    const target = pending;
    setPending(null);
    target?.[choice]?.();
  }

  const alternatives = [{ label: "All dates", onSelect: () => answer("allDates") }];
  if (pending?.thisAndFollowing) {
    alternatives.push({ label: "This and following", onSelect: () => answer("thisAndFollowing") });
  }

  return (
    <SeriesMoveContext.Provider value={{ dropDates, moveDates, moveOccurrence }}>
      {children}
      <ConfirmDialog
        alternatives={alternatives}
        confirmLabel="This date"
        description={pending?.description ?? ""}
        onConfirm={() => answer("thisDate")}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        open={pending !== null}
        title={pending?.title ?? ""}
      />
    </SeriesMoveContext.Provider>
  );
}
