// The gesture already carries the intent (tick = complete, skip = let go, delete = dismiss); the dialog only
// asks how far it reaches: just this occurrence, or everything still open before today. No
// backlog means no dialog. A native series funnels every tick to its head (the oldest open
// occurrence), while a synced-origin series ticks the instance the user pointed at.

import type { PageRecurrenceRule, PageSchedule, PageSummary } from "@pikos/core";
import {
  type CompleteRecurringResult,
  dateKey,
  findRecurringOccurrenceClone,
  formatComesBack,
  formatDateOnly,
  missedOccurrencesBetween,
  occurrenceDateOf,
  parseLocalISO,
  viewerStart,
} from "@pikos/core";
import { startOfDay, subMilliseconds } from "date-fns";
import { createContext, type ReactNode, useContext, useState } from "react";

import { usePages } from "@/shared/context/PagesContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { flipStatusLabel } from "@/shared/utils/flipStatusLabel";
import { quoteTitle } from "@/shared/utils/quoteTitle";
import { skippedLabel } from "@/shared/utils/skippedLabel";
import { usePageLookup } from "@/shared/viewCache/useHeldPages";

/** Which gesture opened the dialog: it decides the copy and the write, never the scope question. */
export type GapKind = "complete" | "delete" | "skip";
export type GapScope = "one" | "all";

interface PendingGap {
  kind: GapKind;
  target: PageSummary;
  pageTitle: string;
  occurrenceDate: string;
  missedDates: string[];
  /** An active mirror is read-first: a delete here removes the local copy only. */
  syncedActive: boolean;
}

/** The last tick of a repeating page, for the open page to say which date is done. */
interface DateCompletion {
  /** How many dates it finished. */
  count: number;
  date: string;
  nextStart: string;
  pageId: string;
}

export interface RecurringGapDialogContextValue {
  requestComplete: (page: PageSummary) => void;
  requestDelete: (page: PageSummary) => void;
  requestSkip: (page: PageSummary) => void;
  deleteDate: (page: PageSummary) => void;
  /** Null until a tick, and after one that finished its series. */
  lastCompletion: DateCompletion | null;
  pending: PendingGap | null;
  confirm: (scope: GapScope) => void;
  cancel: () => void;
}

const RecurringGapDialogContext = createContext<RecurringGapDialogContextValue | null>(null);

export function useRecurringGapDialog(): RecurringGapDialogContextValue {
  const ctx = useContext(RecurringGapDialogContext);
  if (!ctx) {
    throw new Error("useRecurringGapDialog must be used inside a RecurringGapDialogProvider");
  }
  return ctx;
}

/**
 * Dates already taken out of the series: rule EXDATEs, completed and skipped. Day-keyed, because a
 * synced timed exdate is stored as full wall-clock while occurrences match on the day alone.
 */
function occurrenceExclusions(rule: PageRecurrenceRule, head: PageSummary | undefined): string[] {
  return [
    ...rule.rruleExdates,
    ...Object.keys(head?.completedOccurrences ?? {}),
    ...(head?.skippedOccurrences ?? []),
  ].map(dateKey);
}

/**
 * Open occurrences from the head up to (not including) today, minus the one the gesture named. The
 * head is itself part of the backlog whenever the gesture pointed elsewhere, so the window opens a
 * millisecond before its day rather than at the head's own instant. The dialog calls these days
 * "other", never "earlier": a tick lands on the head, so every day left is later than it.
 */
function missedBefore(
  rule: PageRecurrenceRule,
  head: PageSummary | undefined,
  gesturedDate: string
): string[] {
  const headStart = head?.scheduledStart;
  if (!headStart) return [];
  const todayStart = startOfDay(new Date());
  const from = subMilliseconds(startOfDay(parseLocalISO(headStart)), 1);
  if (todayStart <= from) return [];
  const dates = missedOccurrencesBetween(
    rule.rrule,
    rule.scheduledStart,
    from,
    todayStart,
    occurrenceExclusions(rule, head)
  );
  const floor = head.syncedSince;
  return dates.filter((d) => d !== gesturedDate && (!floor || d >= floor));
}

function nextOpenStart(head: PageSummary | undefined): string | null {
  return head?.status === "done" ? null : (head?.scheduledStart ?? null);
}

/** What a screen reader hears after a tick or a skip: the words a sighted person reads on the row. */
function closedAnnouncement(kind: GapKind, head: PageSummary | undefined): string {
  const said = kind === "skip" ? "Skipped" : "Done";
  const nextStart = nextOpenStart(head);
  if (!nextStart) return said;

  return `${said}. ${formatComesBack(nextStart)}`;
}

export function RecurringGapDialogProvider({ children }: { children: ReactNode }) {
  const {
    completeRecurringPage,
    completeRecurringToToday,
    completeSyncedOccurrence,
    listOverridesForRules,
    recurrenceRules,
    skipOccurrences,
    skipRecurringPage,
    skipRecurringToToday,
    skipRenderedOccurrence,
    uncompleteRecurringClone,
  } = usePages();
  const { requestUndoableAction } = useUndoDelete();
  const lookup = usePageLookup();
  const [pending, setPending] = useState<PendingGap | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [lastCompletion, setLastCompletion] = useState<DateCompletion | null>(null);

  /** A moved occurrence is an override row, not a gap: its original date is excluded from the
   *  head's derivation. Synced-origin series only; a native move re-homes via a clone + EXDATE. */
  async function withoutMovedOccurrences(ruleId: string, dates: string[]): Promise<string[]> {
    const overrides: PageSchedule[] = await listOverridesForRules([ruleId]);
    const moved = new Set(
      overrides.filter((s) => s.originalDate).map((s) => dateKey(s.originalDate!))
    );
    return dates.filter((d) => !moved.has(d));
  }

  async function open(kind: GapKind, page: PageSummary): Promise<void> {
    const head = lookup(page.id);
    const rule = recurrenceRules.find((r) => r.pageId === page.id);
    // Not a recurring series, so the caller is wrong to route here. A tick still reaches the writer
    // (which rejects it loudly); a dismissal has nothing to write against.
    if (!rule) {
      if (kind === "complete") void completeRecurringPage(page.id);
      return;
    }
    const gesturedDate = occurrenceDateOf(page) ?? dateKey(head?.scheduledStart ?? "");

    // Only a gesture inside the backlog opens the dialog.
    if (!gesturedDate || gesturedDate >= formatDateOnly(new Date())) return run(kind, page, "one");

    const candidates = missedBefore(rule, head, gesturedDate);
    if (candidates.length === 0) return run(kind, page, "one");
    const missedDates = head?.syncState
      ? await withoutMovedOccurrences(rule.id, candidates)
      : candidates;
    if (missedDates.length === 0) return run(kind, page, "one");

    setPending({
      kind,
      missedDates,
      occurrenceDate: gesturedDate,
      pageTitle: head?.title || page.title || "Untitled",
      syncedActive: head?.syncState === "active",
      target: page,
    });
  }

  async function run(
    kind: GapKind,
    page: PageSummary,
    scope: GapScope,
    missedDates: string[] = []
  ): Promise<void> {
    if (kind === "delete") return dismiss(page, scope, missedDates);

    const isSkip = kind === "skip";
    const closeOccurrence = isSkip ? skipRenderedOccurrence : completeSyncedOccurrence;
    const closeHead = isSkip ? skipRecurringPage : completeRecurringPage;
    const closeToToday = isSkip ? skipRecurringToToday : completeRecurringToToday;
    const occurrence = occurrenceDateOf(page);
    const result =
      occurrence && page.scheduledStart
        ? await closeOccurrence({
            occurrenceDate: occurrence,
            pageId: page.id,
            scheduledStart: page.scheduledStart,
            ...(page.scheduledEnd ? { scheduledEnd: page.scheduledEnd } : {}),
          })
        : await closeHead(page.id);
    if (scope === "one") {
      if (result) {
        setAnnouncement(closedAnnouncement(kind, result.head));
        if (isSkip) offerSkipUndo(page, [closedDateOf(result)]);
        else {
          noteCompletion(result.head, [closedDateOf(result)]);
          offerCompletionUndo(result);
        }
      }
      return;
    }

    const lastHead = await closeToToday(page.id, {
      maxSteps: missedDates.length,
      ...(result?.head ? { fromHead: result.head } : {}),
    });
    setAnnouncement(closedAnnouncement(kind, lastHead));
    const closedDates = [...(result ? [closedDateOf(result)] : []), ...missedDates];
    if (isSkip) offerSkipUndo(page, closedDates);
    else noteCompletion(lastHead, closedDates);
  }

  function noteCompletion(head: PageSummary | undefined, closed: (string | undefined)[]): void {
    const nextStart = nextOpenStart(head);
    const date = closed[0];
    const completion =
      head && nextStart && date ? { count: closed.length, date, nextStart, pageId: head.id } : null;
    setLastCompletion(completion);
  }

  function closedDateOf({ clone, head }: CompleteRecurringResult): string | undefined {
    return findRecurringOccurrenceClone([head], clone.id)?.occurrenceDate;
  }

  function offerSkipUndo(page: PageSummary, closed: (string | undefined)[]): void {
    const dates = closed.filter((date) => date !== undefined);
    if (dates.length === 0) return;

    async function undo(): Promise<void> {
      for (const date of dates) await uncompleteRecurringClone(page.id, date);
    }
    requestUndoableAction(
      `skip:${page.id}:${dates[0]}`,
      skippedLabel(page, dates.length),
      () => void undo()
    );
  }

  /** One tick is taken back by uncompleting the occurrence it finished, the write that unticking
   *  its done copy makes. The notice says when the page is back, as its row did leaving. */
  function offerCompletionUndo(result: CompleteRecurringResult): void {
    const completed = findRecurringOccurrenceClone([result.head], result.clone.id);
    if (!completed) return;

    const nextStart = result.head.status === "done" ? null : viewerStart(result.head);
    const label = nextStart ? formatComesBack(nextStart) : flipStatusLabel(1, 0);
    requestUndoableAction(
      `complete:${result.head.id}:${completed.occurrenceDate}`,
      label,
      () => void uncompleteRecurringClone(completed.seriesId, completed.occurrenceDate)
    );
  }

  async function dismiss(page: PageSummary, scope: GapScope, missedDates: string[]): Promise<void> {
    const gesturedDate = occurrenceDateOf(page) ?? dateKey(page.scheduledStart ?? "");
    const dates = scope === "all" ? [gesturedDate, ...missedDates] : [gesturedDate];
    const undo = await skipOccurrences(page.id, dates);
    const label =
      dates.length === 1
        ? `Deleted this date of ${quoteTitle(page.title)}`
        : `Deleted ${dates.length} dates of ${quoteTitle(page.title)}`;
    requestUndoableAction(`delete-date:${page.id}:${gesturedDate}`, label, () => void undo());
  }

  function requestComplete(page: PageSummary): void {
    void open("complete", page);
  }

  function requestDelete(page: PageSummary): void {
    void open("delete", page);
  }

  function requestSkip(page: PageSummary): void {
    void open("skip", page);
  }

  function deleteDate(page: PageSummary): void {
    void dismiss(page, "one", []);
  }

  function confirm(scope: GapScope): void {
    const target = pending;
    setPending(null);
    if (!target) return;
    void run(target.kind, target.target, scope, target.missedDates);
  }

  function cancel(): void {
    setPending(null);
  }

  const value: RecurringGapDialogContextValue = {
    cancel,
    confirm,
    deleteDate,
    lastCompletion,
    pending,
    requestComplete,
    requestDelete,
    requestSkip,
  };

  return (
    <RecurringGapDialogContext.Provider value={value}>
      {children}
      <div aria-atomic="true" aria-live="polite" className="sr-only" role="status">
        {announcement}
      </div>
    </RecurringGapDialogContext.Provider>
  );
}
