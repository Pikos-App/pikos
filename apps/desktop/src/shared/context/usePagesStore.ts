// The read half of PagesContext: folders, recurrence rules and tags, the write paths' view of the
// held pages, and the loader WorkspaceContext dispatches at the right point in its lifecycle.
//
// Pages aren't a list here: the view cache's store holds them, and each screen reads what it
// shows. The write paths still describe their edits as a change to a list (`setPages`), which the
// mirror turns into pending writes on the store.

import type {
  Folder,
  PageRecurrenceRule,
  PageSummary,
  StorageAdapter,
  Tag,
  TagCount,
} from "@pikos/core";
import { withCurrentColor } from "@pikos/core";
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from "react";

import { createLogger } from "@/shared/logger";
import type { ViewCacheController } from "@/shared/viewCache/controller";

const log = createLogger("PagesStore");

export interface PagesStore {
  folders: Folder[];
  foldersRef: RefObject<Folder[]>;
  mergePages: (incoming: PageSummary[]) => void;
  pagesRef: RefObject<PageSummary[]>;
  recurrenceRules: PageRecurrenceRule[];
  recurrenceRulesRef: RefObject<PageRecurrenceRule[]>;
  setFolders: Dispatch<SetStateAction<Folder[]>>;
  setPages: Dispatch<SetStateAction<PageSummary[]>>;
  setRecurrenceRules: Dispatch<SetStateAction<PageRecurrenceRule[]>>;
  tags: Tag[];
}

/** `next`, keeping each row of `prev` it equals, and `prev` itself when every row does: a reload
 *  that finds nothing changed then re-renders nothing, and one that finds a change re-renders
 *  only what reads the rows that changed. */
function keepUnchanged<T>(prev: T[], next: T[]): T[] {
  const held = new Map(prev.map((row) => [JSON.stringify(row), row]));
  const kept = next.map((row) => held.get(JSON.stringify(row)) ?? row);
  const isSame = kept.length === prev.length && kept.every((row, i) => row === prev[i]);
  return isSame ? prev : kept;
}

export function usePagesStore({
  adapter,
  registerDataLoader,
  viewCache,
}: {
  adapter: StorageAdapter;
  registerDataLoader: (loader: (() => Promise<void>) | null) => void;
  viewCache: ViewCacheController;
}): PagesStore {
  const [tagList, setTagList] = useState<TagCount[]>([]);
  useEffect(
    () => viewCache.onTags((tags) => setTagList((prev) => keepUnchanged(prev, tags))),
    [viewCache]
  );
  const [folders, setFolders] = useState<Folder[]>([]);
  const [recurrenceRules, setRecurrenceRules] = useState<PageRecurrenceRule[]>([]);

  // Latest-state mirrors for write closures, which outlive their render (debounce timers, queued
  // writes, promise continuations). Written during render, not in an effect, so a handler handed
  // out by this render already reads this render's data.
  const [pagesRef] = useState<RefObject<PageSummary[]>>(() => ({
    get current() {
      return viewCache.heldPages();
    },
    set current(_ignored: PageSummary[]) {},
  }));
  const foldersRef = useRef(folders);
  const recurrenceRulesRef = useRef(recurrenceRules);
  foldersRef.current = folders;
  recurrenceRulesRef.current = recurrenceRules;

  // Read and applied at once, so a second change in the same tick builds on the first.
  function setPages(action: SetStateAction<PageSummary[]>): void {
    const prev = viewCache.heldPages();
    const next = typeof action === "function" ? action(prev) : action;
    viewCache.mirror.apply(prev, next);
  }

  async function loadData(): Promise<void> {
    // Heal the recurring display cache: an out-of-process writer (CLI, mobile) or a prior bug can
    // leave a head's schedule stale. Not awaited: the lists read themselves and refresh if the
    // recompute changes a head.
    adapter.recomputeRecurringSchedules().catch((err: unknown) => {
      log.error("recomputing recurring schedules at launch failed", err);
    });
    // Not awaited either: the heads are scattered through the file, and a cold read of a large
    // workspace's thousands of them held up a launch whose first list doesn't need them. Today
    // and the calendar wait for them themselves.
    void viewCache.loadSeriesHeads();
    void viewCache.loadTags();
    const [loadedFolders, loadedRules] = await Promise.all([
      adapter.listFolders(),
      adapter.listRecurrenceRules(),
    ]);
    setFolders((prev) => keepUnchanged(prev, loadedFolders.map(withCurrentColor)));
    setRecurrenceRules((prev) => keepUnchanged(prev, loadedRules));
  }

  // The registered closure reaches the latest adapter through the ref.
  const loadDataLatestRef = useRef(loadData);
  useEffect(() => {
    loadDataLatestRef.current = loadData;
  });
  useEffect(() => {
    registerDataLoader(() => loadDataLatestRef.current());
    return () => registerDataLoader(null);
  }, [registerDataLoader]);

  function mergePages(incoming: PageSummary[]) {
    viewCache.store.confirm(incoming);
  }

  return {
    folders,
    foldersRef,
    mergePages,
    pagesRef,
    recurrenceRules,
    recurrenceRulesRef,
    setFolders,
    setPages,
    setRecurrenceRules,
    tags: tagList.map((t) => ({ name: t.name, pageCount: t.pageCount, pageIds: [] })),
  };
}
