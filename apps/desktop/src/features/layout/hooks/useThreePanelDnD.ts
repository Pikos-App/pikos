import {
  type DragEndEvent,
  type DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import type { Folder, PageSummary } from "@pikos/core";
import {
  addClockMinutes,
  clockMinutesBetween,
  isDateGroupedView,
  isDone,
  isTimedIso,
  moveScheduleToDay,
  parseLocalISO,
  shiftAllDayEnd,
} from "@pikos/core";
import { format } from "date-fns";
import { useEffect, useRef, useState } from "react";

import { useActiveSortMode } from "@/features/pages/hooks/useActiveSortMode";
import { type CalendarDropTarget, useCalendarDnD } from "@/shared/context/CalendarDnDContext";
import { usePages } from "@/shared/context/PagesContext";
import { useSelection } from "@/shared/context/SelectionContext";
import { type DateMove, useSeriesMove } from "@/shared/context/SeriesMoveContext";
import { useUI } from "@/shared/context/UIContext";
import { useViewCacheController } from "@/shared/context/WorkspaceContext";
import { usePageRowActions } from "@/shared/hooks/usePageRowActions";
import { captureListMotion } from "@/shared/motion/listMotion";
import { cachedListNow } from "@/shared/viewCache/useCachedView";
import { usePageLookup } from "@/shared/viewCache/useHeldPages";

/** Gap between timed pages when multi-dropping on calendar (minutes). */
const MULTI_DROP_GAP_MIN = 15;
/** Gap between point-in-time pages when multi-dropping on calendar (minutes). */
const MULTI_DROP_POINT_GAP_MIN = 30;

/** A timed page's span in clock minutes, the height the grid draws it; undefined for
 *  all-day or unscheduled. */
function getPageDurationMin(page: PageSummary): number | undefined {
  if (!page.scheduledStart || !isTimedIso(page.scheduledStart) || !page.scheduledEnd)
    return undefined;
  const minutes = clockMinutesBetween(
    parseLocalISO(page.scheduledStart),
    parseLocalISO(page.scheduledEnd)
  );
  return minutes > 0 ? minutes : undefined;
}

/** The end a page dropped on `day`'s all-day strip takes: an all-day page keeps how many
 *  days it spans, as it does dragged within the strip; a timed or undated page becomes
 *  that one day. */
function allDayDropEnd(page: PageSummary, day: string): string | undefined {
  return shiftAllDayEnd(page.scheduledStart, page.scheduledEnd, parseLocalISO(day));
}

/** Excludes synced mirrors: the reconciler owns their schedule and folder, so the
 *  backend rejects a drop that changes either and the page silently reverts. */
function unlockedIds(ids: string[], lookup: (id: string) => PageSummary | undefined): string[] {
  return ids.filter((id) => !lookup(id)?.scheduleLocked);
}

export function useThreePanelDnD() {
  const { folders, movePages, reorderFolders } = usePages();
  const { dropDates } = useSeriesMove();
  const { moveToFolder } = usePageRowActions();
  const { activeViewId } = useUI();
  const sortMode = useActiveSortMode();
  const viewCache = useViewCacheController();
  const lookup = usePageLookup();
  const { clearSelection, selectedPageIds } = useSelection();
  const { callExternalDragUpdater, setIsDraggingOverCalendar } = useCalendarDnD();

  const [activePageData, setActivePageData] = useState<PageSummary | null>(null);
  const [activeFolderData, setActiveFolderData] = useState<Folder | null>(null);
  const [draggedPageIds, setDraggedPageIds] = useState<string[]>([]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));

  // Refs kept current each render so the mousemove closure never goes stale.
  const activePageDataRef = useRef<PageSummary | null>(null);
  const foldersRef = useRef(folders);
  const callExternalDragUpdaterRef = useRef(callExternalDragUpdater);
  useEffect(() => {
    foldersRef.current = folders;
  });
  useEffect(() => {
    callExternalDragUpdaterRef.current = callExternalDragUpdater;
  });

  // Where the last mousemove over the calendar would land the page. Read in handleDragEnd to
  // decide whether to schedule or reorder.
  const calendarDropRef = useRef<CalendarDropTarget | null>(null);
  const overCalendarRef = useRef(false);

  const isDragging = activePageData !== null || activeFolderData !== null;
  useEffect(() => {
    if (!isDragging) return;
    document.body.style.userSelect = "none";
    document.documentElement.classList.add("dragging-grab");
    return () => {
      document.body.style.userSelect = "";
      document.documentElement.classList.remove("dragging-grab");
    };
  }, [isDragging]);

  useEffect(() => {
    if (!activePageData || activePageData.scheduleLocked) {
      calendarDropRef.current = null;
      callExternalDragUpdaterRef.current(-1, -1, undefined); // clear ghost
      return;
    }

    activePageDataRef.current = activePageData;

    function onMove(ev: MouseEvent) {
      const page = activePageDataRef.current;
      if (!page) return;
      const folder = foldersRef.current.find((f) => f.id === page.folderId);
      const durationMin = getPageDurationMin(page);
      const result = callExternalDragUpdaterRef.current(
        ev.clientX,
        ev.clientY,
        folder?.color ?? undefined,
        durationMin != null ? durationMin * 60_000 : undefined,
        page.title,
        isDone(page)
      );
      calendarDropRef.current = result;
      const isOver = result !== null;
      if (isOver !== overCalendarRef.current) {
        overCalendarRef.current = isOver;
        setIsDraggingOverCalendar(isOver);
      }
    }

    window.addEventListener("mousemove", onMove);
    return () => {
      window.removeEventListener("mousemove", onMove);
      overCalendarRef.current = false;
      setIsDraggingOverCalendar(false);
    };
  }, [activePageData, setIsDraggingOverCalendar]);

  function handleDragStart({ active }: DragStartEvent) {
    const type = active.data.current?.["type"] as string | undefined;
    if (type === "page") {
      const page = lookup(String(active.id)) ?? null;
      setActivePageData(page);

      if (selectedPageIds.has(String(active.id))) {
        // Today and Upcoming are several lists, so the selection drags in the order it was made.
        const visible = cachedListNow(viewCache, activeViewId, sortMode)?.pages;
        setDraggedPageIds(
          visible
            ? visible.filter((p) => selectedPageIds.has(p.id)).map((p) => p.id)
            : [...selectedPageIds]
        );
      } else {
        clearSelection();
        setDraggedPageIds(page ? [page.id] : []);
      }
    } else if (type === "folder") {
      setActiveFolderData(folders.find((f) => f.id === active.id) ?? null);
      setDraggedPageIds([]);
    }
  }

  /** A cached list holds a window, so the move names the pages it lands between rather than
   *  sending the whole order. Dropped below where it started, it lands after the target. */
  function moveBetweenNeighbours(
    visible: PageSummary[],
    dragged: string[],
    activeId: string,
    overId: string
  ) {
    const moving = dragged.length > 0 ? dragged : [activeId];
    const rest = visible.filter((p) => !moving.includes(p.id));
    const dropIdx = rest.findIndex((p) => p.id === overId);
    const activeIdx = visible.findIndex((p) => p.id === activeId);
    const overIdx = visible.findIndex((p) => p.id === overId);
    if (dropIdx === -1 || activeIdx === -1) return;
    const insertIdx = activeIdx < overIdx ? dropIdx + 1 : dropIdx;
    const place = { after: rest[insertIdx - 1]?.id ?? null, before: rest[insertIdx]?.id ?? null };
    cachedListNow(viewCache, activeViewId, sortMode)?.place(moving, place);
    void movePages(moving, place);
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    const pageData = activePageData;
    const folderData = activeFolderData;
    const calendarDrop = calendarDropRef.current;
    const idsToMove = [...draggedPageIds];
    if (pageData) captureListMotion({ except: [pageData.id, ...idsToMove] });

    setActivePageData(null);
    setActiveFolderData(null);
    setDraggedPageIds([]);
    calendarDropRef.current = null;
    callExternalDragUpdaterRef.current(-1, -1, undefined);

    if (calendarDrop && "day" in calendarDrop && pageData) {
      const targets = unlockedIds(idsToMove.length > 0 ? idsToMove : [pageData.id], lookup);
      const moves = targets.flatMap((id) => {
        const page = lookup(id);
        if (!page) return [];
        const current = { end: page.scheduledEnd, start: page.scheduledStart };
        return [{ pageId: id, ...moveScheduleToDay(current, calendarDrop.day) }];
      });
      if (moves.length > 0) dropDates(moves);
      clearSelection();
      return;
    }

    const calendarStart = calendarDrop && "start" in calendarDrop ? calendarDrop.start : null;
    if (calendarStart && pageData) {
      const targets = unlockedIds(idsToMove.length > 0 ? idsToMove : [pageData.id], lookup);
      if (targets.length === 1) {
        const target = lookup(targets[0] ?? "") ?? pageData;
        let calendarEnd: string | undefined;
        if (isTimedIso(calendarStart)) {
          const durationMin = getPageDurationMin(target);
          if (durationMin != null) {
            calendarEnd = format(
              addClockMinutes(parseLocalISO(calendarStart), durationMin),
              "yyyy-MM-dd'T'HH:mm:ss"
            );
          }
        } else {
          calendarEnd = allDayDropEnd(target, calendarStart);
        }
        dropDates([{ end: calendarEnd, pageId: target.id, start: calendarStart }]);
      } else if (targets.length > 1) {
        const isTimedDrop = isTimedIso(calendarStart);
        if (isTimedDrop) {
          const baseTime = parseLocalISO(calendarStart);
          let offset = 0;
          const moves: DateMove[] = [];
          for (const id of targets) {
            const page = lookup(id);
            const durationMin = page ? getPageDurationMin(page) : undefined;
            const startTime = addClockMinutes(baseTime, offset);
            const start = format(startTime, "yyyy-MM-dd'T'HH:mm:ss");
            const end =
              durationMin != null
                ? format(addClockMinutes(startTime, durationMin), "yyyy-MM-dd'T'HH:mm:ss")
                : undefined;
            moves.push({ end, pageId: id, start });
            offset +=
              (durationMin ?? 0) +
              (durationMin != null ? MULTI_DROP_GAP_MIN : MULTI_DROP_POINT_GAP_MIN);
          }

          dropDates(moves);
        } else {
          dropDates(
            targets.map((id) => {
              const page = lookup(id);
              return {
                end: page && allDayDropEnd(page, calendarStart),
                pageId: id,
                start: calendarStart,
              };
            })
          );
        }
      }
      clearSelection();
      return;
    }

    if (!over || active.id === over.id) return;

    // Derive types from state captured at drag start — active.data.current
    // may be gone if the virtualizer unmounted the original sortable node.
    const at = pageData ? "page" : folderData ? "folder" : undefined;
    const ot = over.data.current?.["type"] as string | undefined;

    if (at === "page" && ot === "page") {
      if (isDateGroupedView(activeViewId)) return;
      if (sortMode !== "manual") return;
      const cached = cachedListNow(viewCache, activeViewId, sortMode);
      if (cached)
        moveBetweenNeighbours(cached.pages, idsToMove, String(active.id), String(over.id));
    } else if (at === "page" && ot === "folder") {
      const folderId = (over.data.current?.["folderId"] as string | null | undefined) ?? null;
      const ids = unlockedIds(idsToMove.length > 0 ? idsToMove : [String(active.id)], lookup);
      moveToFolder(
        ids.flatMap((id) => lookup(id) ?? []),
        folderId
      );
      clearSelection();
    } else if (at === "page" && ot === "view-today") {
      const today = format(new Date(), "yyyy-MM-dd");
      const ids = unlockedIds(idsToMove.length > 0 ? idsToMove : [String(active.id)], lookup);
      dropDates(ids.map((id) => ({ pageId: id, start: today })));
      clearSelection();
    } else if (at === "folder" && ot === "folder") {
      const oldIdx = folders.findIndex((f) => f.id === active.id);
      const newIdx = folders.findIndex((f) => f.id === over.id);
      if (oldIdx === -1 || newIdx === -1 || oldIdx === newIdx) return;
      void reorderFolders(arrayMove(folders, oldIdx, newIdx).map((f) => f.id));
    }
  }

  function handleDragCancel() {
    setActivePageData(null);
    setActiveFolderData(null);
    setDraggedPageIds([]);
    calendarDropRef.current = null;
    callExternalDragUpdaterRef.current(-1, -1, undefined);
  }

  return {
    activeFolderData,
    activePageData,
    draggedPageCount: draggedPageIds.length,
    handleDragCancel,
    handleDragEnd,
    handleDragStart,
    sensors,
  };
}
