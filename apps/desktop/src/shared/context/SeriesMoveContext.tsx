// Every place on the Mac that changes a page's date or time goes through here, so a repeating
// page asks the same question in the same words wherever it is moved: This date moves that one
// date and the series goes on from its next one, This and following dates ends the series there
// and starts a copy of it from the moved date, All dates moves the series' start and time. A
// plain page moves at once. Each says what moved once its write lands; a write that fails has
// already posted its own notice, so nothing here claims it.

import { dateKey, type PageRecurrenceRule, type PageSummary } from "@pikos/core";
import { createContext, type ReactNode, useContext, useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { usePages } from "@/shared/context/PagesContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { postNotice } from "@/shared/events/noticeBus";
import { createLogger } from "@/shared/logger";
import {
  dayInSentence,
  everyDateNotice,
  followingNotice,
  type MovedDate,
  movedWords,
  oneDateNotice,
} from "@/shared/utils/dateMoveWords";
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

/** The moves whose writes landed. */
async function landedOf<T extends DateMove>(
  moves: T[],
  write: (move: T) => Promise<void>
): Promise<T[]> {
  const results = await Promise.allSettled(moves.map((move) => write(move)));

  return moves.filter((move, i) => {
    const result = results[i];
    if (result?.status === "rejected")
      log.error(`moving page ${move.pageId} failed`, result.reason);

    return result?.status === "fulfilled";
  });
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
  const { requestMoveUndo, showNotice } = useUndoDelete();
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

  const repeats = (move: DateMove) => recurrenceRules.some((r) => r.pageId === move.pageId);

  function dropDates(moves: DateMove[]): void {
    askWhichDates(moves.filter(repeats));

    const plain = moves.filter((move) => !repeats(move));
    void dropPlain(plain.map((move) => ({ ...move, page: lookup(move.pageId) })));
  }

  async function dropPlain(drops: (DateMove & { page: PageSummary | undefined })[]): Promise<void> {
    const written = await landedOf(drops, (d) => scheduleOnce(d.pageId, d.start, d.end));
    const landed = written.flatMap((d) => (d.page ? [{ ...d, page: d.page }] : []));
    const [first] = landed;
    if (!first) return;

    const { end, page, start } = first;
    const from = page.scheduledStart ?? undefined;
    const day = dateKey(start);
    const isOneDay = landed.every((d) => dateKey(d.start) === day);
    const label =
      landed.length === 1
        ? `${quoteTitle(page.title)} ${movedWords({ end, from, start })}`
        : `Moved ${landed.length} pages${isOneDay ? ` to ${dayInSentence(day)}` : ""}`;

    requestMoveUndo(
      landed.map((d) => d.pageId),
      label,
      () => void restoreDates(landed.map((d) => d.page))
    );
  }

  function moveDates(moves: DateMove[]): void {
    const plain = moves.filter((move) => !repeats(move));
    void landedOf(plain, (m) => scheduleOnce(m.pageId, m.start, m.end));

    askWhichDates(moves.filter(repeats));
  }

  async function writeThenSay<T extends DateMove>(
    moves: T[],
    write: (move: T) => Promise<void>,
    say: (landed: T[]) => string
  ): Promise<void> {
    const landed = await landedOf(moves, write);
    if (landed.length > 0) showNotice(say(landed));
  }

  function askWhichDates(repeating: DateMove[]): void {
    if (repeating.length === 0) return;

    const single = repeating.length === 1 ? repeating[0] : undefined;
    const splits = repeating.flatMap((m) => {
      const page = lookup(m.pageId);
      const rule = recurrenceRules.find((r) => r.pageId === m.pageId);
      const originalDate = page?.scheduledStart ? dateKey(page.scheduledStart) : "";
      const splittable = rule !== undefined && canSplit(page, rule, originalDate, m.start);

      return splittable ? [{ ...m, originalDate, ruleId: rule.id }] : [];
    });
    const heads = new Map(repeating.map((m) => [m.pageId, lookup(m.pageId)]));
    const sayLanded =
      (one: (title: string, move: MovedDate) => string, many: (count: number) => string) =>
      (landed: DateMove[]) => {
        const [first] = landed;
        if (!first || landed.length > 1) return many(landed.length);

        const head = heads.get(first.pageId);
        const { end, start } = first;
        return one(head?.title ?? "", { end, from: head?.scheduledStart ?? undefined, start });
      };
    const everyOneSplits = splits.length === repeating.length;

    setPending({
      allDates: () => {
        void writeThenSay(
          repeating,
          (m) => scheduleOnce(m.pageId, m.start, m.end),
          sayLanded(everyDateNotice, (count) => `Moved every date of ${count} pages`)
        );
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
            void writeThenSay(
              splits,
              (m) => splitSeries(m.ruleId, m.originalDate, m.start, m.end),
              sayLanded(followingNotice, (count) => `Moved ${count} pages from these dates on`)
            );
          }
        : undefined,
      thisDate: () => {
        void writeThenSay(
          repeating,
          (m) => moveToDate(m.pageId, m.start, m.end),
          sayLanded(oneDateNotice, (count) => `Moved one date of ${count} pages`)
        );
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
    const title = head?.title ?? "";
    const from = headStart ? `${move.originalDate}${headStart.slice(10)}` : undefined;
    const moved = { end: move.end, from, start: move.start };

    setPending({
      allDates: () => {
        if (!headStart) {
          log.error(`moving every date of page ${move.pageId} failed: its first date isn't loaded`);
          postNotice("Couldn't move every date, since the series' first date isn't loaded.");
          return;
        }

        const next = seriesMoveFromOccurrence(headStart, move.originalDate, move.start, move.end);
        void writeThenSay(
          [move],
          () => scheduleOnce(move.pageId, next.start, next.end),
          () => everyDateNotice(title, moved)
        );
      },
      description: splittable
        ? "It repeats. Move just this date, this and the dates after it, or every date it has."
        : "It repeats. Move just this date, or every date it has.",
      thisAndFollowing: splittable
        ? () =>
            void writeThenSay(
              [move],
              (m) => splitSeries(m.ruleId, m.originalDate, m.start, m.end),
              () => followingNotice(title, moved)
            )
        : undefined,
      thisDate: () => {
        void writeThenSay(
          [move],
          (m) => rescheduleVirtualOccurrence(m.ruleId, m.originalDate, m.start, m.end),
          () => oneDateNotice(title, moved)
        );
      },
      title: `Move ${quoteTitle(title)}?`,
    });
  }

  function answer(choice: "thisDate" | "thisAndFollowing" | "allDates"): void {
    const target = pending;
    setPending(null);
    target?.[choice]?.();
  }

  const alternatives = [{ label: "All dates", onSelect: () => answer("allDates") }];
  if (pending?.thisAndFollowing) {
    alternatives.push({
      label: "This and following dates",
      onSelect: () => answer("thisAndFollowing"),
    });
  }

  return (
    <SeriesMoveContext.Provider value={{ dropDates, moveDates, moveOccurrence }}>
      {children}
      <ConfirmDialog
        action={{ label: "This date", onSelect: () => answer("thisDate") }}
        alternatives={alternatives}
        description={pending?.description ?? ""}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        open={pending !== null}
        title={pending?.title ?? ""}
      />
    </SeriesMoveContext.Provider>
  );
}
