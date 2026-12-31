// The data surface for pages, folders, tags and recurrence rules: declares the contract every
// consumer reads (PagesContextValue) and composes it from the hooks beside it, one per job.

import type {
  CompletedPagesFilter,
  CompletedPagesResponse,
  CompleteRecurringResult,
  Folder,
  OverdueMove,
  Page,
  PageFilter,
  PageRecurrenceRule,
  PageStatus,
  PageSummary,
  Placement,
  SearchResponse,
  StorageError,
  Tag,
} from "@pikos/core";
import type {
  FolderUpdate,
  NewRecurrenceRule,
  PageUpdate,
  RecurrenceRuleUpdate,
} from "@pikos/core";
import {
  dateKey,
  isOpen,
  localToday,
  planSeriesCatchUp,
  storageErrorUserMessage,
  toPageSummary,
  toStorageError,
} from "@pikos/core";
import { createContext, type ReactNode, useContext } from "react";

import { postNotice } from "@/shared/events/noticeBus";
import { recordOpen } from "@/shared/lib/recentOpens";
import { createLogger } from "@/shared/logger";
import { flushPendingProducers } from "@/shared/pendingWrites";

import { useAppSettings } from "./AppSettingsContext";
import { editsSinceCopied } from "./editsSinceCopied";
import { useFolderWrites } from "./useFolderWrites";
import { usePagesStore } from "./usePagesStore";
import { usePageWriteQueue } from "./usePageWriteQueue";
import { type NewPageFields, usePageWrites } from "./usePageWrites";
import {
  type GapRunOptions,
  type RenderedOccurrence,
  useRecurringWrites,
} from "./useRecurringWrites";
import { useScheduleWrites } from "./useScheduleWrites";
import { useWorkspaceInternal } from "./WorkspaceContext";

export type { GapRunOptions };

const log = createLogger("PagesContext");

export interface PagesContextValue {
  folders: Folder[];
  tags: Tag[];
  recurrenceRules: PageRecurrenceRule[];
  getPage: (id: string) => Promise<Page | null>;
  /** The full page once every write of it from this window has landed, so a read after an
   *  outside change never sees the database without a save of ours that is still on its way. */
  getPageAfterWrites: (id: string) => Promise<Page | null>;
  createPage: (opts: NewPageFields) => Promise<Page>;
  updatePage: (id: string, patch: PageUpdate) => void;
  recordPageOpened: (id: string) => void;
  flushPage: (id: string) => Promise<void>;
  deletePage: (id: string) => Promise<void>;
  clearPendingDescription: (id: string) => Promise<void>;
  softDeletePage: (id: string) => Promise<void>;
  restorePage: (id: string) => Promise<void>;
  createFolder: (opts: { name: string; color?: string }) => Promise<Folder>;
  updateFolder: (id: string, updates: FolderUpdate) => Promise<void>;
  /** No DB write: the colour is already persisted (external-calendar recolor writes via the sync
   *  adapter), so this avoids a full workspace reload to repaint one swatch. */
  patchFolderColor: (folderId: string, color: string) => void;
  deleteFolder: (id: string) => Promise<void>;
  softDeleteFolder: (id: string) => Promise<void>;
  restoreFolder: (id: string) => Promise<void>;
  reorderPages: (folderId: string | null, orderedIds: string[]) => Promise<void>;
  movePages: (ids: string[], place: Placement) => Promise<void>;
  /**
   * Bulk complete/uncomplete in one transaction. Optimistic; rolls back and surfaces a per-page
   * error on failure. One write instead of N concurrent updatePage calls, which race the WAL pool
   * and drop some completions. Non-recurring pages only: recurring completion goes through
   * completeRecurringPage.
   */
  setPagesStatus: (ids: string[], status: PageStatus, completedAt: string | null) => Promise<void>;
  reorderFolders: (orderedIds: string[]) => Promise<void>;
  scheduleOnce: (pageId: string, start: string, end?: string) => Promise<void>;
  /** A repeating page moves only the head's date, and the series goes on from its next one; a
   *  plain page goes to scheduleOnce. The moved date becomes a copy of the head, announced as
   *  `page:replaced`. A person's move asks first, through useSeriesMove. A failure is posted as a
   *  notice, then thrown. */
  moveToDate: (pageId: string, start: string, end?: string) => Promise<void>;
  /**
   * Move to today on an overdue repeating page: the page lands on `move.start` and its series is
   * caught up as `planSeriesCatchUp` says, read from the series as it stands at the write. Resolves
   * to what puts it all back, or null when the copy became a synced series' moved date, which has
   * no undo. A failure is posted as a notice, then thrown.
   */
  catchUpSeries: (move: OverdueMove) => Promise<(() => Promise<void>) | null>;
  clearSchedule: (pageId: string) => Promise<void>;
  createRecurrence: (data: NewRecurrenceRule) => Promise<PageRecurrenceRule>;
  updateRecurrence: (ruleId: string, updates: RecurrenceRuleUpdate) => Promise<PageRecurrenceRule>;
  deleteRecurrence: (ruleId: string) => Promise<void>;
  /** The given rules' override rows, regardless of moved position. */
  listOverridesForRules: (ruleIds: string[]) => Promise<import("@pikos/core").PageSchedule[]>;
  expandRecurrenceRange: (
    rules: PageRecurrenceRule[],
    rangeStart: string,
    rangeEnd: string
  ) => Promise<import("@pikos/core").RawRuleExpansion[]>;
  /** A failure is posted as a notice, then thrown. */
  rescheduleVirtualOccurrence: (
    ruleId: string,
    originalDate: string,
    start: string,
    end?: string
  ) => Promise<void>;
  /** Bumped when an override row changes with no page or rule changing: the calendar's override
   *  fetch is keyed on range and rule set, so an in-place move is otherwise invisible to it. */
  overridesVersion: number;
  /**
   * Complete the head's own occurrence. `head` overrides the state lookup so a sequential run can
   * chain off the previous call's recomputed head. Null when the re-entrancy guard swallowed the
   * call.
   */
  completeRecurringPage: (
    pageId: string,
    head?: PageSummary
  ) => Promise<CompleteRecurringResult | null>;
  /** Complete one rendered occurrence of a synced-origin series, keyed on its original date. Null
   *  when the guard swallowed the call. */
  completeSyncedOccurrence: (input: RenderedOccurrence) => Promise<CompleteRecurringResult | null>;
  completeRecurringToToday: (
    pageId: string,
    opts?: GapRunOptions
  ) => Promise<PageSummary | undefined>;
  /** `completeRecurringPage`, with the date left on the calendar as skipped rather than done. */
  skipRecurringPage: (
    pageId: string,
    head?: PageSummary
  ) => Promise<CompleteRecurringResult | null>;
  /** `completeRecurringToToday`, skipping. */
  skipRecurringToToday: (pageId: string, opts?: GapRunOptions) => Promise<PageSummary | undefined>;
  /** Skip one rendered date of any series, wherever it falls. Null when the guard swallowed the
   *  call. */
  skipRenderedOccurrence: (input: RenderedOccurrence) => Promise<CompleteRecurringResult | null>;
  /** Deletes dates from a series, leaving no page behind. Resolves to what puts them back. */
  skipOccurrences: (pageId: string, dates: string[]) => Promise<() => Promise<void>>;
  /** This and following: the series ends before `originalDate`, and a copy of its page repeats
   *  from the moved date, announced as `page:replaced`. A failure is posted as a notice, then
   *  thrown. */
  splitSeries: (ruleId: string, originalDate: string, start: string, end?: string) => Promise<void>;
  /**
   * Uncomplete a recurring done or skipped clone (native or synced) rather than flip its status, which a
   * recompute would revert. Returns true when handled; the caller must not fall through.
   */
  maybeUncompleteRecurringClone: (page: PageSummary, nextStatus: PageStatus) => boolean;
  /** Takes one completed occurrence back: its done copy goes and the series opens on it again. */
  uncompleteRecurringClone: (seriesId: string, occurrenceDate: string) => Promise<void>;
  /**
   * Occurrence-uncomplete of a native recurring head. Returns false (non-recurring, active-synced,
   * or legacy completion) to leave the caller to its plain flip.
   */
  uncompleteRecurringHead: (pageId: string) => Promise<boolean>;
  uncompleteRecurringOrFlip: (pageId: string) => Promise<void>;
  listCompletedPages: (filter: CompletedPagesFilter) => Promise<CompletedPagesResponse>;
  mergePages: (incoming: PageSummary[]) => void;
  searchPages: (
    query: string,
    includeCompleted?: boolean,
    filter?: PageFilter
  ) => Promise<SearchResponse>;
  searchTags: (query: string) => Promise<string[]>;
  /** Typed so consumers can branch on err.kind without leaking raw sqlx/Tauri text. */
  pageErrors: Map<string, StorageError>;
  clearPageError: (id: string) => void;
}

const PagesContext = createContext<PagesContextValue | null>(null);

export function PagesProvider({ children }: { children: ReactNode }) {
  const { adapter, eventBus, registerDataLoader, viewCache } = useWorkspaceInternal();
  const { emit } = eventBus;
  const { defaultFolderId } = useAppSettings();

  const {
    folders,
    foldersRef,
    mergePages,
    pagesRef,
    recurrenceRules,
    recurrenceRulesRef,
    setFolders,
    setPages,
    setRecurrenceRules,
    tags,
  } = usePagesStore({ adapter, registerDataLoader, viewCache });

  const {
    cancelPendingWrite,
    clearPageError,
    enqueue,
    flushPage,
    hasUnsavedText,
    optimistic,
    pageErrors,
    updatePage,
  } = usePageWriteQueue({ adapter, emit, mirror: viewCache.mirror });

  function recordPageOpened(id: string): void {
    const at = recordOpen(id);
    // A lost open time costs a recent-pages entry, never data, so it isn't worth a notice.
    enqueue(id, () => adapter.updatePage(id, { lastOpenedAt: at })).catch((e: unknown) => {
      log.warn(`recording page ${id} opened failed`, e);
    });
  }

  const recurring = useRecurringWrites({
    adapter,
    adoptCreated: (page) => viewCache.adoptCreated(page),
    enqueue,
    pagesRef,
    recurrenceRulesRef,
    setPages,
    setRecurrenceRules,
    updatePage,
  });

  const {
    createFolder,
    deleteFolder,
    patchFolderColor,
    reorderFolders,
    restoreFolder,
    softDeleteFolder,
    updateFolder,
  } = useFolderWrites({
    adapter,
    emit,
    foldersRef,
    hasUnsavedText,
    optimistic,
    pagesRef,
    setFolders,
    setPages,
  });

  const {
    clearPendingDescription,
    createPage: createPageOnly,
    deletePage,
    reorderPages,
    restorePage,
    setPagesStatus,
    softDeletePage,
  } = usePageWrites({
    adapter,
    cancelPendingWrite,
    defaultFolderId,
    emit,
    foldersRef,
    optimistic,
    pagesRef,
    setPages,
  });

  const { clearSchedule, scheduleOnce } = useScheduleWrites({
    adapter,
    optimistic,
    pagesRef,
    patchRecomputedHead: recurring.patchRecomputedHead,
    recurrenceRulesRef,
    setPages,
    setRecurrenceRules,
  });

  async function createPage(opts: NewPageFields): Promise<Page> {
    const page = await createPageOnly(opts);
    viewCache.adoptCreated(page);
    return page;
  }

  function getPage(id: string): Promise<Page | null> {
    return viewCache.body(id);
  }

  function getPageAfterWrites(id: string): Promise<Page | null> {
    return enqueue(id, () => viewCache.body(id));
  }

  function listCompletedPages(filter: CompletedPagesFilter): Promise<CompletedPagesResponse> {
    return adapter.listCompletedPages(filter);
  }

  function searchPages(
    query: string,
    includeCompleted?: boolean,
    filter?: PageFilter
  ): Promise<SearchResponse> {
    return adapter.searchPages(query, includeCompleted, filter);
  }

  function searchTags(query: string): Promise<string[]> {
    return adapter.searchTags(query);
  }

  async function movePages(ids: string[], place: Placement): Promise<void> {
    try {
      const { orders } = await adapter.movePages(ids, place);
      const moved = new Map(orders);
      setPages((prev) =>
        prev.map((p) => {
          const sortOrder = moved.get(p.id);
          return sortOrder === undefined ? p : { ...p, sortOrder };
        })
      );
    } catch (err) {
      const error = toStorageError(err);
      // A neighbour that moved or went since the list loaded: the refresh after every write
      // redraws the list as it is, which says enough. Anything else, the move didn't happen.
      const isStaleList = error.kind === "Conflict" || error.kind === "NotFound";
      log.warn(isStaleList ? "move refused" : "move failed", error);
      if (!isStaleList) postNotice(storageErrorUserMessage(error, "moving pages"));
    }
  }

  function reportFailedMove(what: string, doing: string, err: unknown): void {
    const error = toStorageError(err);
    log.error(`moving ${what} failed`, error);
    postNotice(storageErrorUserMessage(error, doing));
  }

  async function moveToDate(pageId: string, start: string, end?: string): Promise<void> {
    const rule = recurrenceRulesRef.current.find((r) => r.pageId === pageId);
    const headStart = pagesRef.current.find((p) => p.id === pageId)?.scheduledStart;
    if (!rule || !headStart) return scheduleOnce(pageId, start, end);

    await moveHeadDate(pageId, rule.id, headStart, start, end);
  }

  /** The head's own date leaves the series as a copy of the head, which it returns, or null when
   *  a synced series moved it in place as an override row. */
  async function moveHeadDate(
    pageId: string,
    ruleId: string,
    headStart: string,
    start: string,
    end?: string
  ): Promise<PageSummary | null> {
    try {
      // The moved date is a copy of the head, and the open editor follows to it, so the body
      // still waiting in the editor's autosave has to be on the head before the copy is made.
      await flushPendingProducers();
      const moved = await enqueue(pageId, async () => {
        const clone = await recurring.rescheduleVirtualOccurrence(
          ruleId,
          dateKey(headStart),
          start,
          end
        );
        await recurring.patchRecomputedHead(pageId);
        return clone;
      });
      if (moved) emit("page:replaced", { from: pageId, to: moved.id });
      return moved;
    } catch (err) {
      reportFailedMove(`one date of page ${pageId}`, "moving this date", err);
      throw err;
    }
  }

  async function catchUpSeries(move: OverdueMove): Promise<(() => Promise<void>) | null> {
    const { end, pageId, previousEnd, previousStart, start } = move;
    const rule = recurrenceRulesRef.current.find((r) => r.pageId === pageId);
    const head = pagesRef.current.find((p) => p.id === pageId);
    const headStart = head?.scheduledStart;

    if (!rule || !head || !headStart) {
      await scheduleOnce(pageId, start, end);
      return () => scheduleOnce(pageId, previousStart, previousEnd);
    }

    const moved = head.syncState ? await movedDatesOf(rule.id) : [];
    const { landsOnSeriesDate, skipDates } = planSeriesCatchUp(head, rule, localToday(), moved);
    const copy = landsOnSeriesDate
      ? null
      : await moveHeadDate(pageId, rule.id, headStart, start, end);
    const copyAsMade = copy && (await adapter.getPage(copy.id));

    let unskip: (() => Promise<void>) | null = null;
    try {
      if (skipDates.length > 0) unskip = await recurring.skipOccurrences(pageId, skipDates);
    } catch (err) {
      reportFailedMove(`the missed dates of page ${pageId}`, "skipping the missed dates", err);
      throw err;
    }

    const isCopyInPlace = !landsOnSeriesDate && !copy;
    if (isCopyInPlace) return null;

    return async () => {
      await unskip?.();
      if (copyAsMade) await rejoinMovedDate(pageId, rule.id, dateKey(headStart), copyAsMade);
    };
  }

  /** Dates a synced-origin series moved as override rows, which the head's derivation already
   *  leaves out. */
  async function movedDatesOf(ruleId: string): Promise<string[]> {
    const overrides = await adapter.listPageSchedulesForRules([ruleId]);
    return overrides.flatMap((s) => (s.originalDate ? [dateKey(s.originalDate)] : []));
  }

  /**
   * Puts a date `moveHeadDate` copied out back into its series. What was changed on the copy since
   * goes back onto the head, and a copy ticked or skipped since does the same to the date it returns to. The copy
   * goes last, so a step that fails leaves one page too many rather than one too few.
   */
  async function rejoinMovedDate(
    pageId: string,
    ruleId: string,
    originalDate: string,
    copyAsMade: Page
  ): Promise<void> {
    const copyId = copyAsMade.id;
    try {
      await flushPendingProducers();
      const copy = await getPageAfterWrites(copyId);
      if (copy) {
        const edits = editsSinceCopied(copy, copyAsMade);
        const isCopyEdited = Object.keys(edits).length > 0;
        if (isCopyEdited) {
          updatePage(pageId, edits);
          await flushPage(pageId);
        }
        await addReminders(copyId, pageId);
      }

      await enqueue(pageId, async () => {
        const rule = await adapter.removeRuleExdate(ruleId, originalDate);
        setRecurrenceRules((prev) => prev.map((r) => (r.id === ruleId ? rule : r)));
        await recurring.patchRecomputedHead(pageId);
      });
      if (copy && !isOpen(copy)) await closeDate(pageId, originalDate, copy.status);
      emit("page:replaced", { from: copyId, to: pageId });
      if (copy) await deletePage(copyId);
    } catch (err) {
      reportFailedMove(`page ${copyId} back into its series`, "putting this date back", err);
      throw err;
    }
  }

  /** Gives `toId` the reminders set on `fromId`, beside its own. */
  async function addReminders(fromId: string, toId: string): Promise<void> {
    for (const { minutesBefore } of await adapter.listPageReminders(fromId)) {
      await adapter.createPageReminder({ minutesBefore, pageId: toId });
    }
  }

  /** Completes or skips `date` of a series, which has to be the one the series is open on. */
  async function closeDate(pageId: string, date: string, as: PageStatus): Promise<void> {
    const head = await enqueue(pageId, () => adapter.getPage(pageId));
    const isOpenOnDate = !!head?.scheduledStart && dateKey(head.scheduledStart) === date;
    const close = as === "skipped" ? recurring.skipRecurringPage : recurring.completeRecurringPage;
    const closed = isOpenOnDate ? await close(pageId, toPageSummary(head)) : null;

    if (!closed) throw new Error(`page ${pageId} is not open on ${date}`);
  }

  async function rescheduleVirtualOccurrence(
    ruleId: string,
    originalDate: string,
    start: string,
    end?: string
  ): Promise<void> {
    try {
      await recurring.rescheduleVirtualOccurrence(ruleId, originalDate, start, end);
    } catch (err) {
      reportFailedMove(`${originalDate} of rule ${ruleId}`, "moving this date", err);
      throw err;
    }
  }

  async function splitSeries(
    ruleId: string,
    originalDate: string,
    start: string,
    end?: string
  ): Promise<void> {
    const pageId = recurrenceRulesRef.current.find((r) => r.id === ruleId)?.pageId;

    if (!pageId) {
      postNotice("Couldn’t move this and the following dates, since the series isn’t loaded.");
      throw new Error(`splitting the series of rule ${ruleId} failed: the rule isn’t loaded`);
    }

    try {
      // The rest of the series is a copy too, as in moveHeadDate.
      await flushPendingProducers();
      const rest = await enqueue(pageId, () =>
        recurring.splitSeries(ruleId, originalDate, start, end)
      );
      emit("page:replaced", { from: pageId, to: rest.id });
    } catch (err) {
      reportFailedMove(
        `${originalDate} and later of rule ${ruleId}`,
        "moving this and the following dates",
        err
      );
      throw err;
    }
  }

  // Named one by one rather than spread: `recurring` also carries
  // patchRecomputedHead, which is internal to the write paths and must not
  // become part of the usePages() surface.
  const {
    completeRecurringPage,
    completeRecurringToToday,
    completeSyncedOccurrence,
    createRecurrence,
    deleteRecurrence,
    expandRecurrenceRange,
    listOverridesForRules,
    maybeUncompleteRecurringClone,
    overridesVersion,
    skipOccurrences,
    skipRecurringPage,
    skipRecurringToToday,
    skipRenderedOccurrence,
    uncompleteRecurringClone,
    uncompleteRecurringHead,
    uncompleteRecurringOrFlip,
    updateRecurrence,
  } = recurring;

  const value: PagesContextValue = {
    catchUpSeries,
    clearPageError,
    clearPendingDescription,
    clearSchedule,
    completeRecurringPage,
    completeRecurringToToday,
    completeSyncedOccurrence,
    createFolder,
    createPage,
    createRecurrence,
    deleteFolder,
    deletePage,
    deleteRecurrence,
    expandRecurrenceRange,
    flushPage,
    folders,
    getPage,
    getPageAfterWrites,
    listCompletedPages,
    listOverridesForRules,
    maybeUncompleteRecurringClone,
    mergePages,
    movePages,
    moveToDate,
    overridesVersion,
    pageErrors,
    patchFolderColor,
    recordPageOpened,
    recurrenceRules,
    reorderFolders,
    reorderPages,
    rescheduleVirtualOccurrence,
    restoreFolder,
    restorePage,
    scheduleOnce,
    searchPages,
    searchTags,
    setPagesStatus,
    skipOccurrences,
    skipRecurringPage,
    skipRecurringToToday,
    skipRenderedOccurrence,
    softDeleteFolder,
    softDeletePage,
    splitSeries,
    tags,
    uncompleteRecurringClone,
    uncompleteRecurringHead,
    uncompleteRecurringOrFlip,
    updateFolder,
    updatePage,
    updateRecurrence,
  };

  return <PagesContext.Provider value={value}>{children}</PagesContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePages(): PagesContextValue {
  const ctx = useContext(PagesContext);
  if (!ctx) throw new Error("usePages must be used within <PagesProvider>");
  return ctx;
}
