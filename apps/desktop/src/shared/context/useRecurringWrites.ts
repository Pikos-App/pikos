// None of these writes owns the head: the backend derivation does. Each hands the command over
// and adopts what the recompute produced (patchRecomputedHead), since a locally guessed head is
// wrong. Clone-minting paths are fire-and-forget from controls with no disabled state, so each
// is re-entrancy guarded.

import type {
  CompleteRecurringInput,
  CompleteRecurringResult,
  NewRecurrenceRule,
  PageRecurrenceRule,
  PageSchedule,
  PageStatus,
  PageSummary,
  PageUpdate,
  RawRuleExpansion,
  RecurrenceRuleUpdate,
  StorageAdapter,
} from "@pikos/core";
import {
  dateKey,
  findRecurringOccurrenceClone,
  formatDateOnly,
  getLocalTimezone,
  toStorageError,
  viewerWallClock,
} from "@pikos/core";
import { type Dispatch, type RefObject, type SetStateAction, useRef, useState } from "react";

/** Chaining + bound for a "complete everything to today" run. `fromHead` carries the recomputed
 * head returned by the gesture that opened the run: `pages` state lags a sequential loop, so a
 * state read would re-complete the same occurrence. `maxSteps` is the runaway backstop. */
export interface GapRunOptions {
  fromHead?: PageSummary;
  maxSteps?: number;
}

/** One occurrence as rendered: its original date, and its times as the engine emits them. */
export interface RenderedOccurrence {
  pageId: string;
  occurrenceDate: string;
  scheduledStart: string;
  scheduledEnd?: string;
}

/** How a gesture closes an occurrence: finished, or let go. */
type ClosedStatus = Exclude<PageStatus, "not_started">;

export interface RecurringWrites {
  completeRecurringPage: (
    pageId: string,
    head?: PageSummary
  ) => Promise<CompleteRecurringResult | null>;
  completeRecurringToToday: (
    pageId: string,
    opts?: GapRunOptions
  ) => Promise<PageSummary | undefined>;
  completeSyncedOccurrence: (input: RenderedOccurrence) => Promise<CompleteRecurringResult | null>;
  createRecurrence: (data: NewRecurrenceRule) => Promise<PageRecurrenceRule>;
  deleteRecurrence: (ruleId: string) => Promise<void>;
  expandRecurrenceRange: (
    rules: PageRecurrenceRule[],
    rangeStart: string,
    rangeEnd: string
  ) => Promise<RawRuleExpansion[]>;
  listOverridesForRules: (ruleIds: string[]) => Promise<PageSchedule[]>;
  maybeUncompleteRecurringClone: (page: PageSummary, nextStatus: PageStatus) => boolean;
  overridesVersion: number;
  /** Adopt the head the backend derivation produced. Also reached from the one-off schedule write. */
  patchRecomputedHead: (pageId: string, dropCloneId?: string) => Promise<void>;
  /** The page the occurrence became, or null when it moved in place as an override row or the
   *  guard swallowed the call. */
  rescheduleVirtualOccurrence: (
    ruleId: string,
    originalDate: string,
    start: string,
    end?: string
  ) => Promise<PageSummary | null>;
  skipRecurringPage: (
    pageId: string,
    head?: PageSummary
  ) => Promise<CompleteRecurringResult | null>;
  skipRecurringToToday: (pageId: string, opts?: GapRunOptions) => Promise<PageSummary | undefined>;
  skipRenderedOccurrence: (input: RenderedOccurrence) => Promise<CompleteRecurringResult | null>;
  skipOccurrences: (pageId: string, dates: string[]) => Promise<() => Promise<void>>;
  /** The new series' page. */
  splitSeries: (
    ruleId: string,
    originalDate: string,
    start: string,
    end?: string
  ) => Promise<PageSummary>;
  uncompleteRecurringClone: (seriesId: string, occurrenceDate: string) => Promise<void>;
  uncompleteRecurringHead: (pageId: string) => Promise<boolean>;
  uncompleteRecurringOrFlip: (pageId: string) => Promise<void>;
  updateRecurrence: (ruleId: string, updates: RecurrenceRuleUpdate) => Promise<PageRecurrenceRule>;
}

/** Replaces any copy already listed: an idempotent repeat returns the same clone, and a fetch
 *  that ran during the write can land it first. Appending blind listed the page twice. */
function upsertPage(pages: PageSummary[], page: PageSummary): PageSummary[] {
  return pages.some((p) => p.id === page.id)
    ? // Stryker disable next-line ConditionalExpression: the copy already listed is the same page
      pages.map((p) => (p.id === page.id ? page : p))
    : [...pages, page];
}

export function useRecurringWrites({
  adapter,
  adoptCreated,
  enqueue,
  pagesRef,
  recurrenceRulesRef,
  setPages,
  setRecurrenceRules,
  updatePage,
}: {
  adapter: StorageAdapter;
  /** Holds a page the write made and puts it on the calendar range on screen, which a page held
   *  only through `setPages` joins at the next refetch. */
  adoptCreated: (page: PageSummary) => void;
  enqueue: <T>(pageId: string, fn: () => Promise<T>) => Promise<T>;
  pagesRef: RefObject<PageSummary[]>;
  recurrenceRulesRef: RefObject<PageRecurrenceRule[]>;
  setPages: Dispatch<SetStateAction<PageSummary[]>>;
  setRecurrenceRules: Dispatch<SetStateAction<PageRecurrenceRule[]>>;
  updatePage: (id: string, patch: PageUpdate) => void;
}): RecurringWrites {
  // Clone-minting writes in flight (completion by page id, virtual reschedule by
  // ruleId|originalDate). Callers are fire-and-forget, so a re-entrant call would mint a
  // duplicate. Checked and added before the first await; cleared on settle.
  const completingRecurringRef = useRef<Set<string>>(new Set());
  // Same guard for rendered occurrences, whose idempotent clone would otherwise append twice.
  const closingRenderedRef = useRef<Set<string>>(new Set());
  const reschedulingVirtualRef = useRef<Set<string>>(new Set());
  const [overridesVersion, setOverridesVersion] = useState(0);

  /** `isRecurring` is the backend's projection, read with the page, so a rule added or removed here
   *  leaves it stale unless patched too. Stale, "Move to today" moved a new series as a plain page. */
  function markRecurring(pageId: string, isRecurring: boolean): void {
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, isRecurring } : p)));
  }

  async function createRecurrence(data: NewRecurrenceRule): Promise<PageRecurrenceRule> {
    const rule = await adapter.createRecurrenceRule(data);
    setRecurrenceRules((prev) => [...prev, rule]);
    markRecurring(data.pageId, true);
    return rule;
  }

  async function updateRecurrence(
    ruleId: string,
    updates: RecurrenceRuleUpdate
  ): Promise<PageRecurrenceRule> {
    const updated = await adapter.updateRecurrenceRule(ruleId, updates);
    setRecurrenceRules((prev) => prev.map((r) => (r.id === ruleId ? updated : r)));
    return updated;
  }

  async function deleteRecurrence(ruleId: string): Promise<void> {
    // Stryker disable next-line OptionalChaining: a rule is only deleted from the state that lists it
    const pageId = recurrenceRulesRef.current.find((r) => r.id === ruleId)?.pageId;
    await adapter.deleteRecurrenceRule(ruleId);
    setRecurrenceRules((prev) => prev.filter((r) => r.id !== ruleId));
    // Stryker disable next-line ConditionalExpression: marking no page is a no-op
    if (pageId) markRecurring(pageId, false);
  }

  /** Re-fetch a recurring head after a backend recompute (which returns void) and patch its
   * derived fields into state. `dropCloneId` removes the deleted done clone in the same update. */
  async function patchRecomputedHead(pageId: string, dropCloneId?: string): Promise<void> {
    const fresh = await adapter.getPage(pageId);
    setPages((prev) => {
      const base = dropCloneId ? prev.filter((p) => p.id !== dropCloneId) : prev;
      if (!fresh) return base;
      return base.map((p) =>
        p.id === pageId
          ? {
              ...p,
              completedAt: fresh.completedAt ?? null,
              completedOccurrences: fresh.completedOccurrences ?? null,
              scheduledEnd: fresh.scheduledEnd ?? null,
              scheduledStart: fresh.scheduledStart ?? null,
              status: fresh.status,
            }
          : p
      );
    });
  }

  /** Uncompletes the NEWEST completed occurrence, then adopts the recomputed head. */
  async function uncompleteRecurringHead(pageId: string): Promise<boolean> {
    const head = pagesRef.current.find((p) => p.id === pageId);
    if (!head || head.scheduleLocked) return false;
    if (!recurrenceRulesRef.current.some((r) => r.pageId === pageId)) return false;
    const map = head.completedOccurrences;
    const keys = map ? Object.keys(map) : [];
    if (keys.length === 0) return false;
    const newestDate = keys.reduce((a, b) => (a > b ? a : b));
    const cloneId = map![newestDate];
    await enqueue(pageId, async () => {
      await adapter.uncompleteRecurringOccurrence({ occurrenceDate: newestDate, pageId });
      await patchRecomputedHead(pageId, cloneId);
    });
    return true;
  }

  async function uncompleteRecurringOrFlip(pageId: string): Promise<void> {
    if (await uncompleteRecurringHead(pageId)) return;
    updatePage(pageId, { completedAt: null, status: "not_started" });
  }

  /**
   * Drag-to-reschedule or popover date pick on a virtual rrule occurrence: materialises it as an
   * independent page (clone of the head, scheduled at the new time) and adds the original date to
   * the head's rruleExdates. An override row instead would not inherit page behaviour: drag would
   * duplicate, and the checkbox would advance the head.
   */
  async function rescheduleVirtualOccurrence(
    ruleId: string,
    originalDate: string,
    start: string,
    end?: string
  ): Promise<PageSummary | null> {
    const guardKey = `${ruleId}|${originalDate}`;
    if (reschedulingVirtualRef.current.has(guardKey)) return null;
    reschedulingVirtualRef.current.add(guardKey);
    try {
      // One backend transaction, so a mid-sequence failure can't leave both the clone and the
      // unexcluded virtual on the calendar.
      const result = await adapter.rescheduleVirtualOccurrence({
        originalDate,
        ruleId,
        scheduledStart: start,
        timezone: getLocalTimezone(),
        ...(end !== undefined && { scheduledEnd: end }),
      });
      // No clone means the occurrence already had an override row that moved in place: no dep the
      // calendar's override fetch watches changed, hence the explicit version bump.
      const { clone } = result;
      if (clone) {
        setPages((prev) => upsertPage(prev, clone));
      } else {
        setOverridesVersion((v) => v + 1);
      }
      // Rule state syncs from the post-merge exdates the backend returns, not a locally computed array.
      setRecurrenceRules((prev) =>
        prev.map((r) => (r.id === ruleId ? { ...r, rruleExdates: result.ruleExdates } : r))
      );

      return clone;
    } finally {
      reschedulingVirtualRef.current.delete(guardKey);
    }
  }

  /** This and following: the series ends before `originalDate` and a copy repeats from the moved
   *  date. Both rules and the new page come back from the one backend transaction. */
  async function splitSeries(
    ruleId: string,
    originalDate: string,
    start: string,
    end?: string
  ): Promise<PageSummary> {
    const result = await adapter.splitSeries({
      originalDate,
      ruleId,
      scheduledStart: start,
      timezone: getLocalTimezone(),
      ...(end !== undefined && { scheduledEnd: end }),
    });

    setPages((prev) => upsertPage(prev, result.page));
    setRecurrenceRules((prev) => [
      ...prev.map((r) => (r.id === ruleId ? result.endedRule : r)),
      result.restRule,
    ]);
    await patchRecomputedHead(result.endedRule.pageId);
    return result.page;
  }

  function listOverridesForRules(ruleIds: string[]) {
    return adapter.listPageSchedulesForRules(ruleIds);
  }

  function expandRecurrenceRange(
    rules: PageRecurrenceRule[],
    rangeStart: string,
    rangeEnd: string
  ) {
    return adapter.expandRecurrenceRange(rules, rangeStart, rangeEnd);
  }

  function completeRecurringPage(pageId: string, head?: PageSummary) {
    return closeRecurringPage("done", pageId, head);
  }

  function skipRecurringPage(pageId: string, head?: PageSummary) {
    return closeRecurringPage("skipped", pageId, head);
  }

  async function closeRecurringPage(
    as: ClosedStatus,
    pageId: string,
    head?: PageSummary
  ): Promise<CompleteRecurringResult | null> {
    const page = head ?? pagesRef.current.find((p) => p.id === pageId);
    // The backend mints one clone and one head-advance per call, so a re-entrant or queued second
    // call would complete two occurrences. Keyed per occurrence (`pageId:date`) so two virtuals of
    // one series aren't dropped.
    const occKey = `${pageId}:${page?.scheduledStart?.slice(0, 10) ?? ""}`;
    if (completingRecurringRef.current.has(occKey)) return null;
    completingRecurringRef.current.add(occKey);
    try {
      // Runs on the per-page mutation queue: a drag's scheduleOnce writes may still be in flight, and
      // a completion racing past them lets the stale schedule write commit AFTER the advance,
      // rewinding the head. Refs are read inside the queued fn so the advance sees settled state.
      return await enqueue(pageId, () => closeRecurringPageQueued(as, pageId, page));
    } finally {
      completingRecurringRef.current.delete(occKey);
    }
  }

  function writeClosed(
    as: ClosedStatus,
    input: CompleteRecurringInput
  ): Promise<CompleteRecurringResult> {
    return as === "done" ? adapter.completeRecurringPage(input) : adapter.skipRecurringPage(input);
  }

  async function closeRecurringPageQueued(
    as: ClosedStatus,
    pageId: string,
    head: PageSummary | undefined
  ): Promise<CompleteRecurringResult | null> {
    // An active synced head must name its occurrence: the reconciler pins `pages.scheduled_start` at
    // the series base, so the backend can't derive it. The wall-clocks convert out of the source
    // zone, matching the clone a virtual completion writes.
    const syncedHead =
      head?.scheduleLocked && head.scheduledStart
        ? {
            occurrenceDate: head.scheduledStart.slice(0, 10),
            scheduledStart: viewerWallClock(head.scheduledStart, head.timezone),
            ...(head.scheduledEnd
              ? { scheduledEnd: viewerWallClock(head.scheduledEnd, head.timezone) }
              : {}),
          }
        : {};

    // A native head names no occurrence, so the backend derives it from the head at write time.
    // Naming the one aimed at keeps a CLI `done` that landed first from becoming a second advance.
    const expected =
      !head?.scheduleLocked && head?.scheduledStart
        ? { expectedOccurrenceDate: head.scheduledStart.slice(0, 10) }
        : {};

    // The series moved under this gesture, so the tick applies to nothing and the watcher's refetch
    // carries the truth. Only a call that sent an expectation absorbs its refusal.
    let result: CompleteRecurringResult;
    try {
      result = await writeClosed(as, { pageId, ...syncedHead, ...expected });
    } catch (err: unknown) {
      if (expected.expectedOccurrenceDate && toStorageError(err).kind === "Conflict") return null;
      throw err;
    }

    adoptCompletion(pageId, result);
    return result;
  }

  /** The advanced head and its closed copy land in the same task, so the calendar draws the swap as
   *  one frame. Held through `setPages` alone, the copy would join the range only at the refetch,
   *  and until then the day would be a page short and the pages beside it re-split the column. */
  function adoptCompletion(pageId: string, result: CompleteRecurringResult): void {
    setPages((prev) => prev.map((p) => (p.id === pageId ? result.head : p)));
    adoptCreated(result.clone);
  }

  function completeRecurringToToday(pageId: string, opts?: GapRunOptions) {
    return closeRecurringToToday("done", pageId, opts);
  }

  function skipRecurringToToday(pageId: string, opts?: GapRunOptions) {
    return closeRecurringToToday("skipped", pageId, opts);
  }

  /** Each step is the ordinary single completion or skip, so the client never computes a date. Stops when
   * the recomputed head reaches today, stops advancing, or the step budget runs out, and returns
   * the head it stopped on. */
  async function closeRecurringToToday(
    as: ClosedStatus,
    pageId: string,
    opts: GapRunOptions = {}
  ): Promise<PageSummary | undefined> {
    const todayKey = formatDateOnly(new Date());
    const budget = opts.maxSteps ?? Number.MAX_SAFE_INTEGER;
    let head = opts.fromHead ?? pagesRef.current.find((p) => p.id === pageId);
    for (let step = 0; step < budget; step++) {
      const start = head?.scheduledStart;
      if (!head || !start || head.status === "done") return head;
      if (dateKey(start) >= todayKey) return head;
      const result = await closeRecurringPage(as, pageId, head);
      if (!result || result.head.scheduledStart === start) return head;
      head = result.head;
    }

    return head;
  }

  async function skipOccurrences(pageId: string, dates: string[]): Promise<() => Promise<void>> {
    // Dismissals are per-occurrence state in the skip-set, not rule EXDATEs. The head is adopted from the
    // recompute because a bulk dismissal can cover the head's own date.
    for (const date of dates) {
      await adapter.skipOccurrence({ occurrenceDate: date, pageId });
    }
    setPages((prev) =>
      prev.map((p) =>
        p.id === pageId
          ? { ...p, skippedOccurrences: [...(p.skippedOccurrences ?? []), ...dates] }
          : p
      )
    );
    await patchRecomputedHead(pageId);

    return async () => {
      for (const date of dates) {
        await adapter.undoSkipOccurrence({ occurrenceDate: date, pageId });
      }
      setPages((prev) =>
        prev.map((p) =>
          p.id === pageId
            ? {
                ...p,
                skippedOccurrences: (p.skippedOccurrences ?? []).filter((d) => !dates.includes(d)),
              }
            : p
        )
      );
      await patchRecomputedHead(pageId);
    };
  }

  // Routing to the unified command; the model is documented on `complete_recurring_page` in the
  // backend.

  function completeSyncedOccurrence(input: RenderedOccurrence) {
    return closeRenderedOccurrence("done", input);
  }

  function skipRenderedOccurrence(input: RenderedOccurrence) {
    return closeRenderedOccurrence("skipped", input);
  }

  /** A calendar's occurrence comes in source-zone wall-clock and is converted to the viewer's zone
   *  here. One of a series made in Pikos is floating, and keeps its times. */
  async function closeRenderedOccurrence(
    as: ClosedStatus,
    input: RenderedOccurrence
  ): Promise<CompleteRecurringResult | null> {
    const key = `${input.pageId}:${input.occurrenceDate}`;
    if (closingRenderedRef.current.has(key)) return null;
    closingRenderedRef.current.add(key);
    const series = pagesRef.current.find((p) => p.id === input.pageId);
    const timezone = series?.syncState ? series.timezone : null;
    let result: CompleteRecurringResult;
    try {
      result = await writeClosed(as, {
        ...input,
        scheduledStart: viewerWallClock(input.scheduledStart, timezone),
        ...(input.scheduledEnd
          ? { scheduledEnd: viewerWallClock(input.scheduledEnd, timezone) }
          : {}),
      });
    } finally {
      closingRenderedRef.current.delete(key);
    }
    adoptCompletion(input.pageId, result);
    return result;
  }

  async function uncompleteRecurringClone(seriesId: string, occurrenceDate: string): Promise<void> {
    const series = pagesRef.current.find((p) => p.id === seriesId);
    const cloneId = series?.completedOccurrences?.[occurrenceDate];
    await adapter.uncompleteRecurringOccurrence({ occurrenceDate, pageId: seriesId });
    await patchRecomputedHead(seriesId, cloneId);
  }

  /**
   * Intercepts the un-check of a recurring done or skipped clone (native or synced). Returns true ONLY when it
   * handled it, so the caller must not fall through: a plain status flip would be reverted by the
   * next recompute. Completion routes through the gap dialog instead.
   */
  function maybeUncompleteRecurringClone(page: PageSummary, nextStatus: PageStatus): boolean {
    if (nextStatus !== "not_started") return false;
    const found = findRecurringOccurrenceClone(pagesRef.current, page.id);
    if (!found) return false;
    void uncompleteRecurringClone(found.seriesId, found.occurrenceDate);
    return true;
  }

  return {
    completeRecurringPage,
    completeRecurringToToday,
    completeSyncedOccurrence,
    createRecurrence,
    deleteRecurrence,
    expandRecurrenceRange,
    listOverridesForRules,
    maybeUncompleteRecurringClone,
    overridesVersion,
    patchRecomputedHead,
    rescheduleVirtualOccurrence,
    skipOccurrences,
    skipRecurringPage,
    skipRecurringToToday,
    skipRenderedOccurrence,
    splitSeries,
    uncompleteRecurringClone,
    uncompleteRecurringHead,
    uncompleteRecurringOrFlip,
    updateRecurrence,
  };
}
