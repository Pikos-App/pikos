import { SortableContext } from "@dnd-kit/sortable";
import type { PageSummary, VirtualRow } from "@pikos/core";
import {
  formatComesBack,
  formatDateOnly,
  isDone,
  isOpen,
  nextDueTodayId,
  nowLocalISO,
  occurrenceDateOf,
  pageActions,
  partitionToggleSelection,
  shouldHideSidebar,
  viewerEnd,
  viewerStart,
} from "@pikos/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type React from "react";

import { Button } from "@/components/ui/button";
import { usePageListRows } from "@/features/layout/hooks/usePageListRows";
import { useScrollAnchor } from "@/features/layout/hooks/useScrollAnchor";
import { PageListItem, useMoveOverdueToToday, usePageListContext } from "@/features/pages";
import { useActiveSortMode } from "@/features/pages/hooks/useActiveSortMode";
import { type Step, useStepPage } from "@/features/pages/hooks/useStepPage";
import { cn } from "@/lib/utils";
import { FolderChip } from "@/shared/components/FolderChip";
import { InsertionLine } from "@/shared/components/InsertionLine";
import { LIST_ROW_SLOT, listRowHeight } from "@/shared/components/listRow";
import { PaneResizeHandle } from "@/shared/components/PaneResizeHandle";
import { RollingCount } from "@/shared/components/RollingCount";
import { ScrollEdge } from "@/shared/components/ScrollEdge";
import { ViewTitle } from "@/shared/components/ViewTitle";
import { STORAGE_KEYS } from "@/shared/constants/storage";
import { useCalendarDnD } from "@/shared/context/CalendarDnDContext";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";
import { usePages } from "@/shared/context/PagesContext";
import { useSelection } from "@/shared/context/SelectionContext";
import { useUI } from "@/shared/context/UIContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useInsertionLine } from "@/shared/hooks/useInsertionLine";
import { useLayoutMode } from "@/shared/hooks/useLayoutMode";
import { useLocalStorage } from "@/shared/hooks/useLocalStorage";
import { useNow } from "@/shared/hooks/useNow";
import { type SendDay, usePageRowActions } from "@/shared/hooks/usePageRowActions";
import { isArrowKeyConsumer, isInteractiveTarget } from "@/shared/keyboard/isInteractiveTarget";
import { useKeyboardShortcut } from "@/shared/keyboard/useKeyboard";
import { registerScreenMenu, setPageListMenuEnabled } from "@/shared/menu/screenMenu";
import { captureListMotion, playListMotion, registerListMotion } from "@/shared/motion/listMotion";
import { flipStatusLabel } from "@/shared/utils/flipStatusLabel";
import { usePageLookup } from "@/shared/viewCache/useHeldPages";

import { useSwitchViewTiming } from "../hooks/useSwitchViewTiming";
import { ConnectCalendarOffer, ImportOffer, QuietCalendarOffer } from "./BringInOffers";
import { PageListEmptyState } from "./PageListEmptyState";
import { PageListHeader, viewName } from "./PageListHeader";

/** Rows past the last one on screen that a cached list loads ahead of scrolling. */
const PRELOAD_ROWS = 30;

/** A section header is a line of text 26pt tall with 10pt above it. Its label starts at one x
 *  whether or not the section folds, so a fold's chevron follows the label and count. Padding
 *  rather than margin, so the virtualizer measures the gap. */
const SECTION_HEADER =
  "flex w-full items-center pt-[calc(10px*var(--ui-text-scale,1))] px-[calc(18px*var(--ui-text-scale,1))]";
const SECTION_LABEL =
  "flex min-h-[calc(26px*var(--ui-text-scale,1))] items-center gap-1.5 text-sm font-semibold text-text-secondary";
const SECTION_COUNT = "-ml-0.5 font-normal text-text-tertiary tabular-nums";

/** A folding section's disclosure: after its label, in tertiary, pointing down while open. */
function SectionChevron({ expanded }: { expanded: boolean }) {
  return (
    <ChevronRight
      aria-hidden
      className={cn("shrink-0 text-text-tertiary transition-transform", expanded && "rotate-90")}
      data-testid="section-chevron"
      size={14}
    />
  );
}

/** A section header or toggle at 100% text: its line, and the space above it. */
const SECTION_HEADER_HEIGHT = 36;

/** "Tuesday, September 15". */
function todaySubtitle(now: Date): string {
  return now.toLocaleDateString(undefined, { day: "numeric", month: "long", weekday: "long" });
}

interface PageListPanelProps {
  width: number;
  onResizeStart: (e: React.MouseEvent) => void;
}

function sharedFolderId(pages: PageSummary[]): string | null | undefined {
  const folderIds = new Set(pages.map((p) => p.folderId ?? null));
  return folderIds.size === 1 ? [...folderIds][0] : undefined;
}

const canMoveToFolder = (page: PageSummary) =>
  pageActions(page).some((a) => a.id === "move-to-folder" && a.offered);

/** Whether the list's own keys may run. A focused row is the list's own item, which Space and the
 *  arrows don't press, so they act on it; any other control holding focus keeps the key. */
function isListKeyFocus(): boolean {
  const focused = document.activeElement;
  const isRowFocused = focused instanceof HTMLElement && focused.matches("[data-page-list-item]");

  return isRowFocused || !isInteractiveTarget(focused);
}

export function PageListPanel({ onResizeStart, width }: PageListPanelProps) {
  const {
    activePage,
    cached,
    completedHasMore,
    completedPages,
    completedTotal,
    folders,
    handleRenameCancel,
    handleRenameChange,
    handleRenameCommit,
    handleSelectPage,
    handleSkip,
    handleToggleStatus,
    loadMoreCompleted,
    onExpandCompleted,
    renamingId,
    requestDeleteMany,
    setRenamingId,
    visiblePages,
  } = usePageListContext();
  const {
    completeRecurringPage,
    completeSyncedOccurrence,
    recurrenceRules,
    setPagesStatus,
    uncompleteRecurringHead,
  } = usePages();
  const {
    activeViewId,
    invitesFirstPage,
    openSortMenu,
    setOpenDialog,
    setOpenSortMenu,
    setSidebarCollapsed,
    setSortMode,
    sidebarCollapsed,
  } = useUI();
  const {
    clearSelection,
    selectAll,
    selectedPageIds,
    setRangeSelection,
    setSelectionAnchorId,
    togglePageSelection,
  } = useSelection();
  const { isDraggingOverCalendar } = useCalendarDnD();
  const { moveOverdueToToday } = useMoveOverdueToToday();
  const { clearDates, moveToFolder, sendToDay, setPriority, skipPages, stopRepeating } =
    usePageRowActions();
  const { requestUndoableAction } = useUndoDelete();
  const sortMode = useActiveSortMode();
  const { canStep, stepPage } = useStepPage(cached?.single ?? null);
  const sidebarHidden = shouldHideSidebar(useLayoutMode());
  const { density, textScale } = useInterfaceSettings();
  /** A row not loaded yet, whose subtitle isn't known. */
  const placeholderHeight = listRowHeight(density, textScale);
  const [overdueCollapsed, setOverdueCollapsed] = useLocalStorage(
    STORAGE_KEYS.overdueCollapsed,
    true
  );
  const [starterFolderId] = useLocalStorage<string | null>(STORAGE_KEYS.starterFolderId, null);
  // Resets to collapsed on every view navigation, on the change itself: remembering the view it was
  // opened on reopened it on a return.
  const [completedCollapsed, setCompletedCollapsed] = useState(true);
  const [completedViewId, setCompletedViewId] = useState(activeViewId);
  if (completedViewId !== activeViewId) {
    setCompletedViewId(activeViewId);
    setCompletedCollapsed(true);
  }
  function toggleCompletedCollapsed() {
    const willExpand = completedCollapsed;
    setCompletedCollapsed(!completedCollapsed);
    if (willExpand) void onExpandCompleted();
  }

  function toggleOverdue() {
    setOverdueCollapsed((v) => !v);
  }

  const pageIds = visiblePages.map((p) => p.id);
  const insertBeforeIdRaw = useInsertionLine(pageIds);
  // Hide the insertion line when dragging toward the calendar or when the list
  // is sorted automatically (reorder won't commit in non-manual modes).
  const insertBeforeId =
    isDraggingOverCalendar || sortMode !== "manual" ? undefined : insertBeforeIdRaw;

  const listRef = useRef<HTMLDivElement>(null);
  /** Where the menu bar's Move to Folder… opens its picker: under the header, since the pages it
   *  moves may be off screen or not in this list at all. */
  const [folderPickerAnchor, setFolderPickerAnchor] = useState<HTMLDivElement | null>(null);
  const [folderPickerPages, setFolderPickerPages] = useState<PageSummary[] | null>(null);
  const navRafRef = useRef<number | null>(null);

  const lookupPage = usePageLookup();
  /** A ticked repeating page that leaves the list says when it's back. */
  function comesBackNote(id: string): string | null {
    const page = lookupPage(id);
    const nextStart = page?.isRecurring && isOpen(page) ? viewerStart(page) : null;
    return nextStart ? formatComesBack(nextStart) : null;
  }

  const isTodayView = activeViewId === "today";
  const isUpcomingView = activeViewId === "upcoming";
  const isStarterFolder = activeViewId === starterFolderId;
  const now = useNow();
  const nextDueId = nextDueTodayId(
    visiblePages.flatMap((p) => {
      const start = viewerStart(p);
      return start ? [{ end: viewerEnd(p), id: p.id, isDone: !isOpen(p), start }] : [];
    }),
    now
  );

  const { navigable, overdue, pageToRowIndex, rowKey, rows } = usePageListRows({
    cached,
    completedCollapsed,
    completedHasMore,
    completedPages,
    isTodayView,
    isUpcomingView,
    now,
    overdueCollapsed,
    visiblePages,
  });

  const todayStr = formatDateOnly(now);
  const isDayDone = completedPages.some(
    (p) => isDone(p) && viewerStart(p)?.slice(0, 10) === todayStr
  );

  const isEmptyView = rows[0]?.type === "empty-state";
  useEffect(() => {
    if (isEmptyView) void onExpandCompleted();
  }, [isEmptyView, activeViewId]);

  const [inboxHasHeld, setInboxHasHeld] = useLocalStorage(STORAGE_KEYS.inboxHasHeld, false);
  const isInboxHolding = activeViewId === "inbox" && rows.some((r) => r.type === "page");
  useEffect(() => {
    if (isInboxHolding && !inboxHasHeld) setInboxHasHeld(true);
  }, [isInboxHolding]);

  /** The view title scrolls with the rows above them, so the rows start this far down the list. */
  const titleRef = useRef<HTMLDivElement>(null);
  const [titleHeight, setTitleHeight] = useState(0);
  useLayoutEffect(() => {
    const title = titleRef.current;
    if (!title) return;

    const observer = new ResizeObserver(() => setTitleHeight(title.offsetHeight));
    observer.observe(title);
    setTitleHeight(title.offsetHeight);
    return () => observer.disconnect();
  }, []);

  /** The list's visible height, which a lone empty state is centred in. */
  const [viewHeight, setViewHeight] = useState(0);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;

    const observer = new ResizeObserver(() => setViewHeight(list.clientHeight));
    observer.observe(list);
    setViewHeight(list.clientHeight);
    return () => observer.disconnect();
  }, []);

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual + React Compiler known issue
  const virtualizer = useVirtualizer({
    count: rows.length,
    estimateSize: (index) => {
      const row = rows[index];
      if (!row) return 52;
      switch (row.type) {
        case "section-header":
        case "completed-toggle":
        case "load-more":
          return SECTION_HEADER_HEIGHT * textScale;
        case "empty-state":
          return 200;
        case "empty-completed":
          return 40;
        case "placeholder":
          return placeholderHeight;
        case "tail":
          return row.count * placeholderHeight;
        case "page":
          return listRowHeight(density, textScale, row.page.subtitle);
      }
    },
    getItemKey: rowKey,
    getScrollElement: () => listRef.current,
    overscan: 15,
    scrollMargin: titleHeight,
  });

  // A cached list loads what scrolls into view, and a little past it, section by section.
  const visibleItems = virtualizer.getVirtualItems();
  const firstVisible = visibleItems[0]?.index ?? 0;
  const lastVisible = visibleItems[visibleItems.length - 1]?.index ?? 0;
  const scrollTop = virtualizer.scrollOffset ?? 0;
  // Coarse, so scrolling inside one tail block re-checks every few rows rather than every pixel.
  const scrolledRows = Math.floor(scrollTop / placeholderHeight);
  const isTitleScrolledAway = titleHeight > 0 && scrollTop >= titleHeight;
  // A lone empty state, with no completed pages or offers under it, sits in the middle of the view.
  const isLoneEmptyState = isEmptyView && rows.length === 1 && !isStarterFolder;
  useEffect(() => {
    if (!cached) return;
    const spans = new Map<string, { first: number; last: number }>();
    const reach = (section: string, first: number, last: number) => {
      const span = spans.get(section);
      if (span) span.last = Math.max(span.last, last);
      else spans.set(section, { first, last });
    };
    const viewport = listRef.current?.clientHeight ?? 0;
    for (const item of virtualizer.getVirtualItems()) {
      const row = rows[item.index];
      if (!row || (row.type !== "page" && row.type !== "placeholder" && row.type !== "tail")) {
        continue;
      }
      if (!row.slot) continue;
      if (row.type !== "tail") {
        reach(row.slot.section, row.slot.index, row.slot.index + PRELOAD_ROWS);
        continue;
      }
      const from = Math.max(0, Math.floor((scrollTop - item.start) / placeholderHeight));
      const to = Math.min(
        row.count - 1,
        Math.floor((scrollTop + viewport - item.start) / placeholderHeight) + PRELOAD_ROWS
      );
      if (to >= from) reach(row.slot.section, row.slot.index + from, row.slot.index + to);
    }
    for (const [section, span] of spans) cached.ensure(section, span.first, span.last);
  }, [rows.length, cached?.ids.length, firstVisible, lastVisible, scrolledRows]);

  useSwitchViewTiming(activeViewId, cached !== null && !cached.loading);

  const hasLoaded = cached !== null && !(cached.loading && cached.ids.length === 0);
  useScrollAnchor(
    listRef,
    virtualizer,
    rows,
    activeViewId,
    hasLoaded ? `${cached.ids.length}|${cached.sections.map((x) => x.count).join(",")}` : null
  );

  const rowsRef = useRef<HTMLDivElement>(null);
  const copiesRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [scroller, rowsEl, copies] = [listRef.current, rowsRef.current, copiesRef.current];
    if (!scroller || !rowsEl || !copies) return;
    return registerListMotion({ copies, rows: rowsEl, scroller });
  }, []);
  // After the scroll anchor, so the rows are measured where they'll be painted.
  useLayoutEffect(() =>
    playListMotion(`${activeViewId}|${sortMode}`, comesBackNote, (id) =>
      handleToggleStatus(id, "done")
    )
  );

  useEffect(() => {
    if (!activePage?.id) return;
    const rowIndex = pageToRowIndex.get(activePage.id);
    if (rowIndex !== undefined) {
      virtualizer.scrollToIndex(rowIndex, { align: "auto" });
    }
  }, [activePage?.id]);

  /** Where the open page last sat in this list. Deleting it closes it, and this is what the
   *  arrows step from afterwards. */
  const lastActiveRef = useRef<{ id: string; index: number; viewId: string } | null>(null);
  useEffect(() => {
    if (!activePage) return;
    const index = navigable.findIndex((p) => p.id === activePage.id);
    lastActiveRef.current =
      index === -1 ? null : { id: activePage.id, index, viewId: activeViewId };
  }, [activePage?.id, activeViewId, navigable]);

  /** The row the deleted open page held, or null when no page was deleted from under the arrows.
   *  A page closed with Mod+W is still in the list, so the arrows stay off as before. */
  function deletedActiveIndex(): number | null {
    const last = lastActiveRef.current;
    const isDeletedHere =
      last !== null && last.viewId === activeViewId && !navigable.some((p) => p.id === last.id);
    return isDeletedHere ? last.index : null;
  }

  function navigatePage(direction: 1 | -1) {
    if (!navigable.length) return;
    if (sidebarCollapsed) setSidebarCollapsed(false);
    listRef.current?.setAttribute("data-keyboard-nav", "1");

    if (!activePage) {
      const deletedIdx = deletedActiveIndex();
      if (deletedIdx === null) return;

      const stepIdx = direction === 1 ? deletedIdx : deletedIdx - 1;
      const page = navigable[Math.max(0, Math.min(navigable.length - 1, stepIdx))];
      if (page) handleSelectPage(page);
      return;
    }

    const currentIdx = navigable.findIndex((p) => p.id === activePage.id);
    if (currentIdx === -1) {
      if (direction === -1) {
        const page = navigable[navigable.length - 1];
        if (page) handleSelectPage(page, { browsed: true });
      }
      return;
    }
    const newIdx = Math.max(0, Math.min(navigable.length - 1, currentIdx + direction));
    if (cached && direction === 1 && newIdx === currentIdx) {
      const next = cached.ids[cached.ids.indexOf(navigable[currentIdx]?.id ?? "") + 1];
      if (next) void cached.rows([next]).then(() => handleSelectPage(next, { browsed: true }));
      return;
    }
    const page = navigable[newIdx];
    if (page) handleSelectPage(page, { browsed: true });
  }

  useKeyboardShortcut(
    "Mod+a",
    () => {
      if (cached) void cached.allIds().then(selectAll);
      else selectAll(visiblePages.map((p) => p.id));
      // Pull focus onto the list (role="group", non-interactive) so the next Space/arrow acts on the
      // selection; otherwise focus stays on a clicked folder row, whose own Space handler swallows it.
      listRef.current?.focus();
    },
    { group: "Page list", label: "Select all open pages in folder", preventDefault: true }
  );

  // Registered globally so Space works after Cmd+A whichever non-editable element holds focus; the
  // `when` gate keeps it inert outside the page-list context.
  async function toggleSelected() {
    await flipStatuses(cached ? await selectedPages() : loadedSelection());
  }

  async function completeSelected() {
    const selected = cached ? await selectedPages() : loadedSelection();
    await flipStatuses(selected.filter(isOpen));
  }

  async function flipStatuses(selected: PageSummary[]) {
    const { recurring, toComplete, toUncomplete } = partitionToggleSelection(selected, (id) =>
      recurrenceRules.some((r) => r.pageId === id)
    );
    captureListMotion({
      ticked: [...toComplete, ...recurring.filter(isOpen).map((p) => p.id)],
    });
    const reopenedSkips = selected
      .filter((p) => p.status === "skipped" && toUncomplete.includes(p.id))
      .map((p) => p.id);
    clearSelection();
    // Plain flips are ONE transactional write per status group, awaited so nothing else writes concurrently.
    if (toComplete.length > 0) await setPagesStatus(toComplete, "done", nowLocalISO());
    if (toUncomplete.length > 0) await setPagesStatus(toUncomplete, "not_started", null);
    offerFlipUndo(toComplete, toUncomplete, reopenedSkips);
    // Recurring completion clones and advances the head, so it can't be a plain flip. Done one at a
    // time to avoid racing the WAL pool, and never through the gap dialog (its single pending slot
    // would drop all but the last), so a bulk tick completes one occurrence each.
    for (const p of recurring) {
      if (!isOpen(p)) {
        if (!(await uncompleteRecurringHead(p.id)))
          await setPagesStatus([p.id], "not_started", null);
        continue;
      }
      const occurrence = occurrenceDateOf(p);
      if (occurrence && p.scheduledStart) {
        await completeSyncedOccurrence({
          occurrenceDate: occurrence,
          pageId: p.id,
          scheduledStart: p.scheduledStart,
          ...(p.scheduledEnd ? { scheduledEnd: p.scheduledEnd } : {}),
        });
      } else await completeRecurringPage(p.id);
    }
  }

  /** Undo flips the plain pages back; a page it reopened is done or skipped again as of now, since the list
   *  doesn't hold when it was first closed. The selection's repeating pages stay as ticked. */
  function offerFlipUndo(completed: string[], reopened: string[], reopenedSkips: string[]) {
    const isNothingFlipped = completed.length === 0 && reopened.length === 0;
    if (isNothingFlipped) return;

    requestUndoableAction(
      `flip-status:${crypto.randomUUID()}`,
      flipStatusLabel(completed.length, reopened.length),
      () => void undoFlip(completed, reopened, reopenedSkips)
    );
  }

  async function undoFlip(completed: string[], reopened: string[], reopenedSkips: string[]) {
    const wasDone = reopened.filter((id) => !reopenedSkips.includes(id));
    if (completed.length > 0) await setPagesStatus(completed, "not_started", null);
    if (wasDone.length > 0) await setPagesStatus(wasDone, "done", nowLocalISO());
    if (reopenedSkips.length > 0) await setPagesStatus(reopenedSkips, "skipped", nowLocalISO());
  }
  useKeyboardShortcut(
    "Space",
    (e) => {
      // Not `repeat: false`, which would let the held key scroll the list.
      if (e.repeat) return;

      if (selectedPageIds.size > 0) {
        void toggleSelected();
      } else if (activePage) {
        handleToggleStatus(activePage.id, activePage.status);
        listRef.current?.focus();
      }
    },
    {
      group: "Page list",
      label: "Complete or reopen",
      preventDefault: true,
      when: () =>
        !renamingId && isListKeyFocus() && (selectedPageIds.size > 0 || activePage !== null),
    }
  );

  useKeyboardShortcut(
    "Shift+Space",
    (e) => {
      if (e.repeat) return;

      skipFromMenu();
      listRef.current?.focus();
    },
    {
      group: "Page list",
      label: "Skip",
      preventDefault: true,
      when: () =>
        !renamingId && isListKeyFocus() && (selectedPageIds.size > 0 || activePage !== null),
    }
  );

  // Registered globally (like Space above) so navigation works whichever non-editable element holds
  // focus. `allowInInputs` stays false, so arrows still move the cursor in the editor and inputs. Stand
  // down when focus is on a control that natively consumes arrows (popover trigger, listbox).
  function canNavigatePages() {
    if (renamingId) return false;

    if (activePage === null && deletedActiveIndex() === null) return false;
    return !isArrowKeyConsumer(document.activeElement);
  }
  // Held-key auto-repeats (e.repeat) coalesce to one navigation per animation frame.
  function navigateFromKey(e: KeyboardEvent, direction: 1 | -1) {
    if (!e.repeat) {
      navigatePage(direction);
      return;
    }
    if (navRafRef.current != null) return;
    navRafRef.current = requestAnimationFrame(() => {
      navRafRef.current = null;
      navigatePage(direction);
    });
  }
  useKeyboardShortcut("ArrowUp", (e) => navigateFromKey(e, -1), {
    group: "Page list",
    label: "Select previous page",
    preventDefault: true,
    repeat: true,
    when: canNavigatePages,
  });
  useKeyboardShortcut("ArrowDown", (e) => navigateFromKey(e, 1), {
    group: "Page list",
    label: "Select next page",
    preventDefault: true,
    repeat: true,
    when: canNavigatePages,
  });

  /** The keys move the open page, and stand down while a selection is up, since the menu's Move Up
   *  moves one page and the keys would otherwise pick which one. */
  function canStepOpenPage(step: Step) {
    const isListFocused = !renamingId && isListKeyFocus();

    return (
      isListFocused &&
      selectedPageIds.size === 0 &&
      activePage !== null &&
      canStep(activePage.id, step)
    );
  }
  function stepOpenPage(step: Step) {
    if (activePage) stepPage(activePage.id, step);
  }
  useKeyboardShortcut("Mod+Alt+ArrowUp", () => stepOpenPage(-1), {
    group: "Page list",
    label: "Move page up",
    preventDefault: true,
    when: () => canStepOpenPage(-1),
  });
  useKeyboardShortcut("Mod+Alt+ArrowDown", () => stepOpenPage(1), {
    group: "Page list",
    label: "Move page down",
    preventDefault: true,
    when: () => canStepOpenPage(1),
  });

  function handlePageClick(page: (typeof visiblePages)[0], e: React.MouseEvent) {
    if (e.shiftKey) {
      const onScreenIds = navigable.map((p) => p.id);
      setRangeSelection(onScreenIds, page.id, activePage?.id);
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      togglePageSelection(page.id);
      return;
    }
    clearSelection();
    setSelectionAnchorId(page.id);
    handleSelectPage(page);
  }

  function loadedSelection(): PageSummary[] {
    return [...visiblePages, ...completedPages].filter((p) => selectedPageIds.has(p.id));
  }

  async function selectedPages(): Promise<PageSummary[]> {
    const loaded = loadedSelection();
    if (!cached) return loaded;
    const held = new Set(loaded.map((p) => p.id));
    const missing = [...selectedPageIds].filter((id) => !held.has(id));
    return missing.length > 0 ? [...loaded, ...(await cached.rows(missing))] : loaded;
  }

  function menuActsOn(triggerId: string): number {
    if (!selectedPageIds.has(triggerId) || selectedPageIds.size <= 1) return 1;
    if (cached) return selectedPageIds.size;
    return Math.max(loadedSelection().length, 1);
  }

  function onMenuTargets(page: PageSummary, action: (pages: PageSummary[]) => void) {
    if (menuActsOn(page.id) === 1) {
      action([page]);
      return;
    }
    if (!cached) {
      action(loadedSelection());
      clearSelection();
      return;
    }
    void selectedPages().then((batch) => {
      action(batch);
      clearSelection();
    });
  }

  /** The menu bar's Page items act on the selection, or on the open page when nothing is selected,
   *  as the row menu acts on the selection its row is in. */
  const hasMenuTarget = selectedPageIds.size > 0 || activePage !== null;
  useEffect(() => {
    setPageListMenuEnabled(hasMenuTarget);
  }, [hasMenuTarget]);
  useEffect(() => () => setPageListMenuEnabled(false), []);

  const menuCommandsRef = useRef({
    completeFromMenu,
    moveToFolderFromMenu,
    renameFromMenu,
    sendFromMenu,
    skipFromMenu,
  });
  menuCommandsRef.current = {
    completeFromMenu,
    moveToFolderFromMenu,
    renameFromMenu,
    sendFromMenu,
    skipFromMenu,
  };
  useEffect(() => {
    const unregister = [
      registerScreenMenu("page_complete", () => menuCommandsRef.current.completeFromMenu()),
      registerScreenMenu("page_skip", () => menuCommandsRef.current.skipFromMenu()),
      registerScreenMenu("page_today", () => menuCommandsRef.current.sendFromMenu("send-today")),
      registerScreenMenu("page_tomorrow", () =>
        menuCommandsRef.current.sendFromMenu("send-tomorrow")
      ),
      registerScreenMenu("page_move_to_folder", () =>
        menuCommandsRef.current.moveToFolderFromMenu()
      ),
      registerScreenMenu("page_rename", () => menuCommandsRef.current.renameFromMenu()),
    ];
    return () => {
      for (const off of unregister) off();
    };
  }, []);

  /** Complete only finishes, never reopens, since the item's name says so. */
  function completeFromMenu() {
    if (selectedPageIds.size > 0) {
      void completeSelected();
      return;
    }

    if (activePage && isOpen(activePage)) handleToggleStatus(activePage.id, activePage.status);
  }

  function skipFromMenu() {
    if (selectedPageIds.size === 0) {
      if (activePage && isOpen(activePage)) handleSkip(activePage.id);
      return;
    }

    void selectedPages().then((pages) => {
      void skipPages(pages);
      clearSelection();
    });
  }

  function sendFromMenu(day: SendDay) {
    if (selectedPageIds.size === 0) {
      if (activePage) sendToDay([activePage], day);
      return;
    }

    void selectedPages().then((pages) => {
      sendToDay(pages, day);
      clearSelection();
    });
  }

  /** A calendar's pages stay in its folder, so they're left out, as the row menu leaves them. */
  function moveToFolderFromMenu() {
    const openMovable = (pages: PageSummary[]) => {
      const movable = pages.filter(canMoveToFolder);
      if (movable.length > 0) setFolderPickerPages(movable);
    };

    if (selectedPageIds.size === 0) {
      if (activePage) openMovable([activePage]);
      return;
    }

    void selectedPages().then(openMovable);
  }

  function moveFolderPickerPages(folderId: string | null) {
    moveToFolder(folderPickerPages ?? [], folderId);

    if (selectedPageIds.size > 0) clearSelection();
  }

  /** Renames in the row, so only a page this list shows, and only one. */
  function renameFromMenu() {
    const isSeveral = selectedPageIds.size > 1;
    if (isSeveral) return;

    const page = selectedPageIds.size === 1 ? loadedSelection()[0] : activePage;
    if (!page) return;

    const rowIndex = pageToRowIndex.get(page.id);
    const canRename = pageActions(page).some((a) => a.id === "rename" && a.offered);
    if (rowIndex === undefined || !canRename) return;

    virtualizer.scrollToIndex(rowIndex, { align: "auto" });
    setRenamingId(page.id);
  }

  function renderPageItem(page: (typeof visiblePages)[0]) {
    const isOnePage = menuActsOn(page.id) === 1;
    const canMoveUp = isOnePage && canStep(page.id, -1);
    const canMoveDown = isOnePage && canStep(page.id, 1);

    return (
      <PageListItem
        folders={folders}
        isActive={activePage?.id === page.id}
        isNextDue={page.id === nextDueId}
        isRenaming={renamingId === page.id}
        isSelected={selectedPageIds.has(page.id)}
        key={page.id}
        menuActsOn={menuActsOn(page.id)}
        onClearDate={() => onMenuTargets(page, clearDates)}
        onCompleteSelection={() => void completeSelected()}
        onDelete={() => onMenuTargets(page, (ps) => requestDeleteMany(ps, menuActsOn(page.id)))}
        onMoveDown={canMoveDown ? () => stepPage(page.id, 1) : undefined}
        onMoveToFolder={(folderId) => onMenuTargets(page, (ps) => moveToFolder(ps, folderId))}
        onMoveUp={canMoveUp ? () => stepPage(page.id, -1) : undefined}
        onPriorityChange={(priority) => onMenuTargets(page, (ps) => setPriority(ps, priority))}
        onRenameCancel={handleRenameCancel}
        onRenameChange={(title) => handleRenameChange(page.id, title)}
        onRenameCommit={(title) => handleRenameCommit(page.id, title)}
        onRenameStart={() => setRenamingId(page.id)}
        onSelect={(e) => handlePageClick(page, e)}
        onSendToDay={(day) => onMenuTargets(page, (pages) => sendToDay(pages, day))}
        onSkip={() => {
          if (menuActsOn(page.id) > 1) onMenuTargets(page, (pages) => void skipPages(pages));
          else handleSkip(page.id);
        }}
        onStopRepeating={() => void stopRepeating(page)}
        onToggleStatus={() => {
          // A multi-select status toggle routes through toggleSelected, which serializes its writes; N
          // concurrent writes hit the WAL race. Single rows flip directly.
          if (menuActsOn(page.id) > 1) void toggleSelected();
          else handleToggleStatus(page.id, page.status);
        }}
        page={page}
        showsFolder={isTodayView || isUpcomingView}
      />
    );
  }

  function renderVirtualRow(row: VirtualRow) {
    switch (row.type) {
      case "empty-state":
        return (
          <PageListEmptyState
            activeViewId={activeViewId}
            {...(isLoneEmptyState && {
              centredIn: { height: viewHeight - titleHeight, titleHeight },
            })}
            finishedToday={completedTotal}
            inboxHasHeld={inboxHasHeld}
            invitesFirstPage={invitesFirstPage}
            isDayDone={isDayDone}
            isExternalCalendar={
              folders.find((f) => f.id === activeViewId)?.isExternalCalendar ?? false
            }
          />
        );

      case "section-header": {
        // Overdue's header also carries an action, so it can't be a single button (a button inside a
        // button is invalid); the collapse toggle stays the row-wide target. The action sits outside
        // the heading so VoiceOver's heading list reads only the section's name and count.
        const isOverdueHeader = row.key === "overdue-header";
        const count = (
          <span className={SECTION_COUNT}>
            · <RollingCount value={row.count} />
          </span>
        );
        return row.collapsible ? (
          <div className={SECTION_HEADER}>
            <h2 className="flex min-w-0 flex-1">
              <button
                aria-expanded={!row.collapsed}
                className={cn(SECTION_LABEL, "min-w-0 flex-1 text-left hover:text-foreground")}
                onClick={isOverdueHeader ? toggleOverdue : undefined}
              >
                {row.label}
                {count}
                <SectionChevron expanded={!row.collapsed} />
              </button>
            </h2>
            {isOverdueHeader && (
              <Button
                className="shrink-0"
                onClick={() =>
                  cached
                    ? void cached.sectionPages("overdue").then(moveOverdueToToday)
                    : moveOverdueToToday(overdue)
                }
                variant="link"
              >
                Move to today
              </Button>
            )}
          </div>
        ) : (
          <h2 className={SECTION_HEADER}>
            <span className={SECTION_LABEL}>
              {row.label} {count}
            </span>
          </h2>
        );
      }

      case "page": {
        // Only show insertion line for active pages (not completed).
        // Date-grouped views have no manual order to insert into.
        const showLine =
          !isTodayView &&
          !isUpcomingView &&
          insertBeforeId === row.page.id &&
          pageIds.includes(row.page.id);
        return (
          <div className={cn("relative", LIST_ROW_SLOT)}>
            {showLine && (
              <div className="absolute top-0 right-0 left-0 z-10 -translate-y-1/2">
                <InsertionLine />
              </div>
            )}
            {renderPageItem(row.page)}
          </div>
        );
      }

      case "completed-toggle":
        return (
          <div className="relative">
            {!isTodayView && !isUpcomingView && insertBeforeId === null && (
              <div className="absolute top-0 right-0 left-0 z-10 -translate-y-1/2">
                <InsertionLine />
              </div>
            )}
            <div className={SECTION_HEADER}>
              <button
                aria-expanded={!completedCollapsed}
                className={cn(SECTION_LABEL, "flex-1 text-left hover:text-foreground")}
                onClick={toggleCompletedCollapsed}
              >
                Completed
                <SectionChevron expanded={!completedCollapsed} />
              </button>
            </div>
          </div>
        );

      case "load-more":
        return (
          <div className="px-[calc(18px*var(--ui-text-scale,1))] py-1.5">
            <Button onClick={() => void loadMoreCompleted()} variant="link-quiet">
              Show more completed
            </Button>
          </div>
        );

      case "empty-completed":
        return (
          <div className="type-ui-sm px-[calc(18px*var(--ui-text-scale,1))] py-3 text-muted-foreground">
            No completed pages
          </div>
        );

      case "placeholder":
        return <div aria-hidden style={{ height: placeholderHeight }} />;

      case "tail":
        return <div aria-hidden style={{ height: row.count * placeholderHeight }} />;
    }
  }

  const hasMultiSelection = selectedPageIds.size > 1;

  return (
    <div
      className="relative flex h-full shrink-0 flex-col border-r border-border-hairline bg-surface-content"
      style={{ width }}
    >
      <PageListHeader
        activeViewId={activeViewId}
        folders={folders}
        isTitleScrolledAway={isTitleScrolledAway}
        onOpenDialog={setOpenDialog}
        openSortMenu={openSortMenu}
        setOpenSortMenu={setOpenSortMenu}
        setSortMode={setSortMode}
        sidebarHidden={sidebarHidden}
        sortMode={sortMode}
      />

      <div aria-hidden className="mx-3 h-0" ref={setFolderPickerAnchor} />
      {folderPickerPages && folderPickerAnchor && (
        <FolderChip
          anchored={{
            anchor: folderPickerAnchor,
            onClose: () => setFolderPickerPages(null),
          }}
          folders={folders}
          onChange={moveFolderPickerPages}
          value={sharedFolderId(folderPickerPages)}
        />
      )}
      <div
        aria-busy={cached?.loading ?? false}
        aria-label={viewName(activeViewId, folders)}
        // eslint-disable-next-line pikos/no-bare-outline-none -- the list shows keyboard focus on its active row, not around the whole list
        className="isolate flex min-h-0 flex-1 flex-col overflow-y-auto focus-visible:outline-none"
        onPointerMove={(e) => e.currentTarget.removeAttribute("data-keyboard-nav")}
        ref={listRef}
        role="group"
        tabIndex={0}
      >
        <ScrollEdge />
        <div ref={titleRef}>
          <ViewTitle
            subtitle={isTodayView ? todaySubtitle(now) : undefined}
            title={viewName(activeViewId, folders)}
          />
        </div>
        <SortableContext items={pageIds} strategy={() => null}>
          <div
            className="shrink-0"
            ref={rowsRef}
            style={{
              height: virtualizer.getTotalSize(),
              position: "relative",
              width: "100%",
            }}
          >
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 z-10"
              ref={copiesRef}
            />
            {virtualizer.getVirtualItems().map((virtualItem) => {
              const row = rows[virtualItem.index];
              if (!row) return null;
              return (
                <div
                  data-index={virtualItem.index}
                  data-row-key={row.key}
                  data-row-kind={row.type}
                  key={virtualItem.key}
                  ref={virtualizer.measureElement}
                  style={{
                    left: 0,
                    position: "absolute",
                    top: 0,
                    transform: `translateY(${virtualItem.start - titleHeight}px)`,
                    // Reduce Motion gives everything a near-instant transition, and a row in the
                    // middle of one is measured (listMotion) where it was.
                    transition: "none",
                    width: "100%",
                  }}
                >
                  {renderVirtualRow(row)}
                </div>
              );
            })}
          </div>
        </SortableContext>
        {isStarterFolder && (
          <div className="flex shrink-0 flex-col gap-2 px-[calc(18px*var(--ui-text-scale,1))] py-6">
            <ConnectCalendarOffer />
            <ImportOffer />
          </div>
        )}
        {isTodayView && invitesFirstPage && <QuietCalendarOffer />}
      </div>

      {hasMultiSelection && (
        <div
          className="type-ui-sm mt-auto border-t border-border px-[calc(18px*var(--ui-text-scale,1))] py-1.5 text-muted-foreground"
          role="status"
        >
          <span className="tabular-nums">{selectedPageIds.size}</span> selected · right-click for
          actions
        </div>
      )}

      <PaneResizeHandle label="Resize page list" onResizeStart={onResizeStart} />
    </div>
  );
}
