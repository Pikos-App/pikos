import type { PagePriority, PageRecurrenceRule, PageSummary } from "@pikos/core";
import {
  formatDateOnly,
  moveScheduleToDay,
  pageActions,
  planMoveOverdueToToday,
  PRIORITY_LABELS,
  storageErrorUserMessage,
  toStorageError,
} from "@pikos/core";
import { addDays, nextMonday, startOfDay } from "date-fns";

import { usePages } from "@/shared/context/PagesContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { postNotice } from "@/shared/events/noticeBus";
import { useMoveToToday } from "@/shared/hooks/useMoveToToday";
import { createLogger } from "@/shared/logger";
import { captureListMotion } from "@/shared/motion/listMotion";
import { quoteTitle } from "@/shared/utils/quoteTitle";

const log = createLogger("pageRowActions");

export type SendDay = "send-today" | "send-tomorrow" | "next-week";

const DAY_NAMES: Record<SendDay, string> = {
  "next-week": "next week",
  "send-today": "today",
  "send-tomorrow": "tomorrow",
};

function resolveDay(day: SendDay, today: Date): Date {
  if (day === "send-today") return today;
  return day === "send-tomorrow" ? addDays(today, 1) : nextMonday(today);
}

interface ScheduleEntry {
  pageId: string;
  start: string | null;
  end: string | undefined;
}

function nameOf(page: PageSummary): string {
  return page.title ? quoteTitle(page.title) : "Page";
}

function countOf(pages: unknown[]): string {
  return pages.length === 1 ? "" : ` ${pages.length} pages`;
}

/** The list row menu's writes that no other list control already makes, each with Undo. */
export function usePageRowActions() {
  const {
    clearSchedule,
    createRecurrence,
    deleteRecurrence,
    folders,
    recurrenceRules,
    scheduleOnce,
    updatePage,
  } = usePages();
  const { requestUndoableAction } = useUndoDelete();
  const { moveToToday } = useMoveToToday();

  // One page at a time, as `useMoveOverdueToToday` does and for the same reason.
  async function apply(entries: ScheduleEntry[]): Promise<void> {
    for (const entry of entries) {
      try {
        if (entry.start === null) await clearSchedule(entry.pageId);
        else await scheduleOnce(entry.pageId, entry.start, entry.end);
      } catch (err) {
        log.error(`rescheduling ${entry.pageId} from the row menu failed`, err);
      }
    }
  }

  /** Moves each page that may be sent to a day onto it, keeping its time and length. A repeating
   *  page is only ever sent to today, which it takes as the Overdue header's Move to today does. */
  function sendToDay(pages: PageSummary[], day: SendDay): void {
    const target = formatDateOnly(resolveDay(day, startOfDay(new Date())));
    const movable = pages.filter((p) => pageActions(p).some((a) => a.id === day && a.offered));
    if (movable.length === 0) return;

    captureListMotion();
    const plain = movable.filter((p) => !p.isRecurring);
    const moves = plain.map((p) => ({
      ...moveScheduleToDay({ end: p.scheduledEnd, start: p.scheduledStart }, target),
      pageId: p.id,
    }));
    const previous = plain.map((p) => ({
      end: p.scheduledEnd ?? undefined,
      pageId: p.id,
      start: p.scheduledStart ?? null,
    }));
    void apply(moves);
    const series = movable.filter((p) => p.isRecurring);
    const undoSeries = moveToToday(planMoveOverdueToToday(series).moves);

    const [only] = movable;
    const label =
      only && movable.length === 1
        ? `${nameOf(only)} moved to ${DAY_NAMES[day]}`
        : `Moved ${movable.length} pages to ${DAY_NAMES[day]}`;
    requestUndoableAction(`send-to-day:${crypto.randomUUID()}`, label, () => {
      void apply(previous);
      undoSeries();
    });
  }

  /** Clears each page's date, ending a repeating page's repeat first. Undo waits for the clearing,
   *  then gives a plain page its date back and a repeating page its rule, skipped dates included,
   *  which brings its date back with it. */
  function clearDates(pages: PageSummary[]): void {
    const dated = pages.filter((p) => p.scheduledStart);
    if (dated.length === 0) return;

    captureListMotion();
    const rules = dated.flatMap((p) => recurrenceRules.filter((r) => r.pageId === p.id));
    const plain = dated.filter((p) => !rules.some((r) => r.pageId === p.id));
    const clearing = clearAll(dated, rules);

    const previous = plain.map((p) => ({
      end: p.scheduledEnd ?? undefined,
      pageId: p.id,
      start: p.scheduledStart ?? null,
    }));
    const [only] = dated;
    const lost = rules.length > 0 ? "no longer repeats or has a date" : "no longer has a date";
    const label =
      only && dated.length === 1 ? `${nameOf(only)} ${lost}` : `Cleared ${dated.length} dates`;

    async function undo(): Promise<void> {
      const endedRules = await clearing;
      await apply(previous);
      for (const rule of endedRules) await restoreRule(rule);
    }
    requestUndoableAction(`clear-date:${crypto.randomUUID()}`, label, () => void undo());
  }

  /** The rules it ended, which leaves out one that failed to end. */
  async function clearAll(
    pages: PageSummary[],
    rules: PageRecurrenceRule[]
  ): Promise<PageRecurrenceRule[]> {
    const ended: PageRecurrenceRule[] = [];
    for (const page of pages) {
      const rule = rules.find((r) => r.pageId === page.id);
      if (rule) {
        try {
          await deleteRecurrence(rule.id);
          ended.push(rule);
        } catch (err) {
          log.error(`ending ${page.id}'s repeat to clear its date failed`, err);
          postNotice(storageErrorUserMessage(toStorageError(err), "clearing this page’s date"));
          continue;
        }
      }

      // clearSchedule reports its own failure.
      await clearSchedule(page.id).catch((err: unknown) =>
        log.error(`clearing ${page.id}'s date failed`, err)
      );
    }

    return ended;
  }

  async function restoreRule(rule: PageRecurrenceRule): Promise<void> {
    try {
      await createRecurrence({
        pageId: rule.pageId,
        rrule: rule.rrule,
        rruleExdates: rule.rruleExdates,
        scheduledStart: rule.scheduledStart,
        ...(rule.scheduledEnd ? { scheduledEnd: rule.scheduledEnd } : {}),
        timezone: rule.timezone,
      });
    } catch (err) {
      log.error(`bringing back the repeat of ${rule.pageId} failed`, err);
      postNotice(storageErrorUserMessage(toStorageError(err), "bringing back a repeat"));
    }
  }

  /** Files the pages in a folder, or the Inbox for null; Undo puts each back where it was. */
  function moveToFolder(pages: PageSummary[], folderId: string | null): void {
    const moving = pages.filter((p) => p.folderId !== folderId);
    if (moving.length === 0) return;

    captureListMotion();
    for (const page of moving) updatePage(page.id, { folderId });

    const folderName = folders.find((f) => f.id === folderId)?.name ?? "Inbox";
    requestUndoableAction(
      `move-to-folder:${crypto.randomUUID()}`,
      `Moved${countOf(moving)} to ${folderName}`,
      () => {
        for (const page of moving) updatePage(page.id, { folderId: page.folderId });
      }
    );
  }

  /** Undo gives each page back the priority it had. */
  function setPriority(pages: PageSummary[], priority: PagePriority): void {
    const changing = pages.filter((p) => p.priority !== priority);
    if (changing.length === 0) return;

    captureListMotion();
    for (const page of changing) updatePage(page.id, { priority });

    const name = priority === 0 ? "No priority" : `${PRIORITY_LABELS[priority]} priority`;
    requestUndoableAction(
      `set-priority:${crypto.randomUUID()}`,
      `Set${countOf(changing)} to ${name}`,
      () => {
        for (const page of changing) updatePage(page.id, { priority: page.priority });
      }
    );
  }

  /** Ends a page's repeat; the undo puts the same rule back, skipped dates included. */
  async function stopRepeating(page: PageSummary): Promise<void> {
    const rule = recurrenceRules.find((r) => r.pageId === page.id);
    if (!rule) return;

    await deleteRecurrence(rule.id);
    requestUndoableAction(
      `stop-repeating:${crypto.randomUUID()}`,
      `${nameOf(page)} no longer repeats`,
      () => void restoreRule(rule)
    );
  }

  return { clearDates, moveToFolder, sendToDay, setPriority, stopRepeating };
}
