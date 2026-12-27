// Navigation and shell UI state. No data fetching: subscribe to WorkspaceContext for pages and
// folders.

import type { PageSummary, SmartViewId, SortMode } from "@pikos/core";
import { isOpen, isSmartViewId } from "@pikos/core";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";

import { STORAGE_KEYS } from "@/shared/constants/storage";
import { usePages } from "@/shared/context/PagesContext";
import { useViewCacheController, useWorkspace } from "@/shared/context/WorkspaceContext";
import { useLocalStorage } from "@/shared/hooks/useLocalStorage";
import {
  EMPTY_PAGE_HISTORY,
  type PageHistory,
  pageHistoryIds,
  replaceCurrentPage,
  stepPageHistory,
  visitPage,
} from "@/shared/lib/pageHistory";
import { waitStarted } from "@/shared/timings";

import { CalendarDateProvider } from "./CalendarDateContext";

/** 'today' | 'upcoming' | 'inbox' | folderId (UUID string) */
export type ActiveViewId = SmartViewId | (string & NonNullable<unknown>);
export type DialogId = "quick-add" | "search" | null;
/** Settings overlay sections. Kept here so external triggers (menu / shortcuts) can deep-link. */
export type SettingsSection =
  | "general"
  | "calendar"
  | "notifications"
  | "calendar-sync"
  | "icloud"
  | "data"
  | "shortcuts"
  | "developer";

export interface UIContextValue {
  activePageId: string | null;
  setActivePage: (page: PageSummary | string | null) => void;
  activeViewId: ActiveViewId;
  setActiveViewId: (id: ActiveViewId) => void;
  rightPanel: "editor" | "calendar";
  setRightPanel: (panel: "editor" | "calendar") => void;
  /** Page that was active before switching to calendar. Restored on Cmd+Shift+C back to editor. */
  lastEditorPageId: string | null;
  setLastEditorPageId: (id: string | null) => void;
  highlightedPageId: string | null;
  flashPageBlock: (pageId: string) => void;
  /**
   * One-shot scroll target for the calendar timed grid. The token increments per request so the
   * consumer applies each once, even when re-targeting the same hour.
   */
  calendarScrollRequest: { hour: number; token: number } | null;
  requestCalendarScroll: (hour: number) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean | ((prev: boolean) => boolean)) => void;
  /**
   * A focus session is hiding the left panels. Every consumer that hides them must read this
   * alongside `sidebarCollapsed`.
   *
   * Deliberately not persisted, and not written through `sidebarCollapsed`: that flag is the user's
   * standing choice, so a session that set it would survive the quit and the next launch, panels
   * gone with nothing to explain why. An explicit toggle mid-session clears this too.
   */
  focusZen: boolean;
  setFocusZen: (v: boolean) => void;
  pageListDrawerOpen: boolean;
  setPageListDrawerOpen: (v: boolean) => void;
  getSortMode: (viewId: string, fallback?: SortMode) => SortMode;
  setSortMode: (viewId: string, mode: SortMode) => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  settingsSection: SettingsSection;
  setSettingsSection: (section: SettingsSection) => void;
  /** A first launch on which no page has been added yet. */
  invitesFirstPage: boolean;
  openSortMenu: string | null;
  setOpenSortMenu: (id: string | null) => void;
  openDialog: string | null;
  /**
   * Open or close a dialog. `prefill` is consumed once by the dialog on open and cleared when it
   * closes.
   */
  setOpenDialog: (id: DialogId | null, prefill?: string) => void;
  dialogPrefill: string | null;
  /**
   * Open a page in the editor, setting activePageId atomically and bypassing setRightPanel's
   * restore logic. `focusBody` puts the cursor at the end of the body once the page loads. `browsed`
   * marks an arrow step through the list, which page history keeps as one entry per run.
   */
  openPage: (
    page: PageSummary | string,
    options?: { browsed?: boolean; findWords?: string; focusBody?: boolean }
  ) => void;
  stepHistory: (direction: -1 | 1) => Promise<void>;
  takeBodyFocus: (pageId: string) => boolean;
  /** The words a search found in the page's body, once, as the page opens. */
  takeFindWords: (pageId: string) => string | null;
  /** Counts opens that carry find words, so the page already in the editor hears one too. */
  findRequests: number;
}

const UIContext = createContext<UIContextValue | null>(null);

export function UIProvider({ children }: { children: ReactNode }) {
  const { consumeFirstLaunch, on, workspace } = useWorkspace();
  const { folders } = usePages();
  const viewCache = useViewCacheController();
  const [activePageId, setActivePageId] = useLocalStorage<string | null>(
    STORAGE_KEYS.lastActivePageId,
    null
  );
  const [activeViewId, setActiveViewIdRaw] = useLocalStorage<ActiveViewId>(
    STORAGE_KEYS.lastActiveViewId,
    "inbox"
  );
  const [rightPanel, setRightPanelRaw] = useLocalStorage<"editor" | "calendar">(
    STORAGE_KEYS.rightPanel,
    "editor"
  );
  const [lastEditorPageId, setLastEditorPageId] = useLocalStorage<string | null>(
    STORAGE_KEYS.lastEditorPageId,
    null
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useLocalStorage(
    STORAGE_KEYS.sidebarCollapsed,
    false
  );
  const [focusZen, setFocusZen] = useState(false);
  const [pageListDrawerOpen, setPageListDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [invitesFirstPage, setInvitesFirstPage] = useState(false);
  const [openSortMenu, setOpenSortMenu] = useState<string | null>(null);
  const [openDialog, setOpenDialogRaw] = useState<string | null>(null);
  const [dialogPrefill, setDialogPrefill] = useState<string | null>(null);
  function setOpenDialog(id: DialogId | null, prefill?: string) {
    setOpenDialogRaw(id);
    setDialogPrefill(id === null ? null : (prefill ?? null));
    // Dismiss Settings when opening a global dialog so closing the dialog
    // returns the user to the workspace, not back into Settings.
    if (id !== null) setSettingsOpen(false);
  }
  const [sortModes, setSortModes] = useLocalStorage<Record<string, SortMode>>(
    STORAGE_KEYS.sortModes,
    {}
  );

  const [highlightedPageId, setHighlightedPageId] = useState<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function flashPageBlock(pageId: string) {
    if (highlightTimerRef.current !== null) clearTimeout(highlightTimerRef.current);
    setHighlightedPageId(pageId);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedPageId(null);
      highlightTimerRef.current = null;
    }, 1600);
  }

  const [calendarScrollRequest, setCalendarScrollRequest] = useState<{
    hour: number;
    token: number;
  } | null>(null);
  const calendarScrollTokenRef = useRef(0);
  function requestCalendarScroll(hour: number) {
    calendarScrollTokenRef.current += 1;
    setCalendarScrollRequest({ hour, token: calendarScrollTokenRef.current });
  }

  function setActiveViewId(id: ActiveViewId) {
    if (id !== activeViewId) waitStarted("switch view");
    setActiveViewIdRaw(id);
  }

  function setActivePage(page: PageSummary | string | null) {
    if (page === null) setActivePageId(null);
    else if (typeof page === "string") setActivePageId(page);
    else setActivePageId(page.id);
    setPageListDrawerOpen(false);
  }

  function setRightPanel(panel: "editor" | "calendar") {
    if (panel === "calendar" && rightPanel !== "calendar") {
      setLastEditorPageId(activePageId);
      setActivePageId(null);
    } else if (panel === "editor" && rightPanel !== "editor") {
      setActivePageId(lastEditorPageId);
    }
    setRightPanelRaw(panel);
  }

  // The database answers whether the pages the editor remembers can still be shown. At launch a
  // completed page doesn't come back; after a change from outside only a trashed one closes, since
  // a page being read stays put once it's done.
  const openIdsRef = useRef<(string | null)[]>([]);
  useEffect(() => {
    openIdsRef.current = [activePageId, lastEditorPageId];
  });
  useEffect(() => {
    if (!viewCache || !workspace) return;
    let cancelled = false;
    function closeUnless(
      cache: NonNullable<typeof viewCache>,
      isShowable: (page: PageSummary) => boolean
    ) {
      const [active, last] = openIdsRef.current;
      const ids = [active, last].filter((id): id is string => id != null);
      if (ids.length === 0) return;
      void cache.currentRows(ids).then((found) => {
        if (cancelled) return;
        const showable = new Set(found.filter(isShowable).map((p) => p.id));
        if (active != null && !showable.has(active)) setActivePage(null);
        if (last != null && !showable.has(last)) setLastEditorPageId(null);
      });
    }
    closeUnless(viewCache, isOpen);
    const unsubscribe = viewCache.onOutsideChange(() => closeUnless(viewCache, () => true));
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [viewCache, workspace?.id]);

  useEffect(() => {
    if (!invitesFirstPage) return;

    return on("page:created", () => {
      setInvitesFirstPage(false);
      setPageListDrawerOpen(false);
    });
  }, [invitesFirstPage]);

  // A ref, not state: the editor reads it once, as the page's content lands, and nothing renders it.
  const bodyFocusRef = useRef<string | null>(null);
  const findWordsRef = useRef<{ pageId: string; words: string } | null>(null);
  const [findRequests, setFindRequests] = useState(0);

  /** `openPage` without the focus request, so render can call it: render may not write a ref. */
  function showPage(id: string) {
    setActivePageId(id);
    setRightPanelRaw("editor");
    setPageListDrawerOpen(false);
  }

  // A ref, not state: nothing renders it, and a step reads it after awaiting the database.
  const historyRef = useRef<PageHistory>(EMPTY_PAGE_HISTORY);

  useEffect(() => {
    return on("page:replaced", ({ from, to }) => {
      const follow = (id: string | null) => (id === from ? to : id);
      historyRef.current = replaceCurrentPage(historyRef.current, from, to);
      setActivePageId(follow);
      setLastEditorPageId(follow);
    });
  }, []);

  function openPage(
    page: PageSummary | string,
    options?: { browsed?: boolean; findWords?: string; focusBody?: boolean }
  ) {
    const id = typeof page === "string" ? page : page.id;
    bodyFocusRef.current = options?.focusBody ? id : null;
    findWordsRef.current = options?.findWords ? { pageId: id, words: options.findWords } : null;
    if (options?.findWords) setFindRequests((count) => count + 1);
    historyRef.current = visitPage(historyRef.current, id, {
      browsed: options?.browsed ?? false,
      showing: activePageId,
    });
    showPage(id);
  }

  async function stepHistory(direction: -1 | 1) {
    const ids = pageHistoryIds(historyRef.current);
    const open = viewCache
      ? new Set((await viewCache.rows(ids)).filter(isOpen).map((p) => p.id))
      : new Set(ids);
    const stepped = stepPageHistory(historyRef.current, activePageId, direction, (id) =>
      open.has(id)
    );

    if (!stepped) return;

    historyRef.current = stepped.history;
    bodyFocusRef.current = null;
    findWordsRef.current = null;
    showPage(stepped.id);
  }

  function takeBodyFocus(pageId: string): boolean {
    if (bodyFocusRef.current !== pageId) return false;
    bodyFocusRef.current = null;
    return true;
  }

  function takeFindWords(pageId: string): string | null {
    const request = findWordsRef.current;
    if (request?.pageId !== pageId) return null;
    findWordsRef.current = null;
    return request.words;
  }

  // The remembered view and page are checked against the workspace once it has loaded, and a
  // first launch opened on today beside the calendar. Done here, during render, because this provider
  // owns the state it corrects: from a child it would be an update to another component
  // mid-render, which React rejects. Whether the remembered pages still exist is the database's
  // answer, in the effect above.
  const [checkedWorkspaceId, setCheckedWorkspaceId] = useState<string | null>(null);
  if (workspace && workspace.id !== checkedWorkspaceId) {
    // Stryker disable next-line CallExpression: checking again on every render reaches the same state
    setCheckedWorkspaceId(workspace.id);
    if (!isSmartViewId(activeViewId) && !folders.some((f) => f.id === activeViewId)) {
      setActiveViewIdRaw("inbox");
    }
    if (consumeFirstLaunch()) {
      setActiveViewIdRaw("today");
      setRightPanelRaw("calendar");
      setInvitesFirstPage(true);
      // In a window too narrow for the list, the drawer is the only place the invitation shows.
      setPageListDrawerOpen(true);
    }
  }

  /** `fallback` lets a caller that knows what kind of view this is pick the
   *  starting order (see `useActiveSortMode`); a stored choice still wins. */
  function getSortMode(viewId: string, fallback: SortMode = "manual"): SortMode {
    return sortModes[viewId] ?? fallback;
  }

  function setSortMode(viewId: string, mode: SortMode) {
    setSortModes((prev) => ({ ...prev, [viewId]: mode }));
  }

  const value: UIContextValue = {
    activePageId,
    activeViewId,
    calendarScrollRequest,
    dialogPrefill,
    findRequests,
    flashPageBlock,
    focusZen,
    getSortMode,
    highlightedPageId,
    invitesFirstPage,
    lastEditorPageId,
    openDialog,
    openPage,
    openSortMenu,
    pageListDrawerOpen,
    requestCalendarScroll,
    rightPanel,
    setActivePage,
    setActiveViewId,
    setFocusZen,
    setLastEditorPageId,
    setOpenDialog,
    setOpenSortMenu,
    setPageListDrawerOpen,
    setRightPanel,
    setSettingsOpen,
    setSettingsSection,
    setSidebarCollapsed,
    setSortMode,
    settingsOpen,
    settingsSection,
    sidebarCollapsed,
    stepHistory,
    takeBodyFocus,
    takeFindWords,
  };

  return (
    <UIContext.Provider value={value}>
      <CalendarDateProvider>{children}</CalendarDateProvider>
    </UIContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useUI(): UIContextValue {
  const ctx = useContext(UIContext);
  if (!ctx) throw new Error("useUI must be used within <UIProvider>");
  return ctx;
}
