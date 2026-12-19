import type { CalendarBlock, OverflowPill as OverflowPillData, PageSummary } from "@pikos/core";
import {
  buildDayBlocks,
  collapsedBandPillHeight,
  collapseUnderWidth,
  COMPACT_MODE_WIDTH_PX,
  DRAG_THRESHOLD,
  formatTimeRange,
  GRID_END_HOUR,
  GRID_START_HOUR,
  mapHourToY,
  mapYToDate,
  remapBlocksForCollapse,
  TITLE_MIN_WIDTH_PX,
} from "@pikos/core";
import { format, isSameDay } from "date-fns";
import { Check } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import { useCalendarSettings } from "@/shared/context/CalendarSettingsContext";
import { usePages } from "@/shared/context/PagesContext";

import { blockKeys } from "../utils/blockKeys";
import { SPOKEN_DAY_FORMAT } from "../utils/blockLabel";
import {
  BAR_EDGE_CLASSES,
  BLOCK_TIME_TEXT_CLASS,
  chipFolderStyle,
  WEEKEND_TINT_CLASS,
} from "../utils/calendarColors";
import { DROP_WHEN_CLASS, DROP_WHEN_FLIP_PX, dropWhenLabel } from "../utils/dropWhen";
import { NowIndicator } from "./NowIndicator";
import { OverflowPill } from "./OverflowPill";
import { PageBlock } from "./PageBlock";

const PILL_OUTER_EDGE_PAD = 2;

/**
 * Anchored to leftPct=0/widthPct=100 so "+N more" spans the column inside the squished band.
 * Pills hug the band's outer edge, leaving its inner edge clear for straddling blocks to intrude.
 */
function makeCollapsedBandPill(
  blocks: CalendarBlock[],
  bandTop: number,
  bandHeight: number,
  edge: "top" | "bottom"
): OverflowPillData {
  const pillHeight = collapsedBandPillHeight(bandHeight);
  const top =
    edge === "top"
      ? bandTop + PILL_OUTER_EDGE_PAD
      : bandTop + bandHeight - pillHeight - PILL_OUTER_EDGE_PAD;
  return { blocks, countOnly: false, height: pillHeight, leftPct: 0, top, widthPct: 100 };
}

export interface BlockDragStartInfo {
  pageId: string;
  block: CalendarBlock;
  dayIndex: number;
  clientY: number;
  folderColor: string | undefined;
  originalDate?: string;
}

export interface BlockResizeStartInfo {
  pageId: string;
  block: CalendarBlock;
  dayIndex: number;
  originalDate?: string;
}

export interface DragGhost {
  top: number;
  height: number;
  isCompact: boolean;
  folderColor: string | undefined;
  title?: string | undefined;
  isDone?: boolean | undefined;
}

export interface ResizeGhost {
  pageId: string;
  /** Day column index the resize gesture originated on — scopes the ghost to a single continuation segment of a multi-day block. */
  dayIndex: number;
  bottom: number;
}

interface DayColumnProps {
  day: Date;
  dayIndex: number;
  dragGhost: DragGhost | null;
  draggingPageId: string | null;
  autoOpenPageId: string | null;
  isCurrentWeek: boolean;
  isDropTarget: boolean;
  now: Date;
  /** The key each done copy takes over from its open occurrence, from `occurrenceKeys`. */
  occurrences: Map<string, string>;
  onBlockDragStart: (info: BlockDragStartInfo) => void;
  onBlockResizeStart: (info: BlockResizeStartInfo) => void;
  onBlockSettled: () => void;
  onAutoOpenConsumed: () => void;
  onAutoOpenDismissed: () => void;
  onCreatePage: (day: Date, start: Date, end?: Date) => Promise<void> | void;
  onPageDoubleClick: (pageId: string) => void;
  pages: PageSummary[];
  resizeGhost: ResizeGhost | null;
  settlingPageId: string | null;
}

export function DayColumn({
  autoOpenPageId,
  day,
  dayIndex,
  dragGhost,
  draggingPageId,
  isCurrentWeek,
  isDropTarget,
  now,
  occurrences,
  onAutoOpenConsumed,
  onAutoOpenDismissed,
  onBlockDragStart,
  onBlockResizeStart,
  onBlockSettled,
  onCreatePage,
  onPageDoubleClick,
  pages,
  resizeGhost,
  settlingPageId,
}: DayColumnProps) {
  const { folders } = usePages();
  const {
    collapse,
    geometry,
    hoveredBand,
    metrics,
    setBottomCollapsed,
    setHoveredBand,
    setTopCollapsed,
  } = useCalendarSettings();
  const folderColorMap = new Map(
    folders.flatMap((f) => (f.color ? [[f.id, f.color] as [string, string]] : []))
  );

  const rawBlocks = buildDayBlocks(pages, day, metrics);
  const {
    bottomCollapsed,
    topCollapsed,
    visible: blocks,
  } = remapBlocksForCollapse(rawBlocks, geometry, metrics.compactBlockHeight);
  const isToday = isSameDay(now, day);
  const weekend = day.getDay() === 0 || day.getDay() === 6;

  const minDragHeight = metrics.minResizeHeight;

  // Gridlines only for the visible hour range; collapsed bands render as stripes via the dim overlay.
  const hourLineFirst = collapse.topCollapsed ? collapse.topHour : GRID_START_HOUR;
  const hourLineLast = collapse.bottomCollapsed ? collapse.bottomHour : GRID_END_HOUR;
  const hours = Array.from({ length: hourLineLast - hourLineFirst }, (_, i) => hourLineFirst + i);

  const containerRef = useRef<HTMLDivElement>(null);

  // Column width drives the dense-day overflow and compact rules. The first read is synchronous
  // (useLayoutEffect) to avoid a frame of "wide" rendering before ResizeObserver fires.
  const [columnWidth, setColumnWidth] = useState(0);
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const sync = () => {
      const next = el.getBoundingClientRect().width;
      setColumnWidth((prev) => (prev === next ? prev : next));
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { pills, visible: visibleBlocks } = collapseUnderWidth(
    blocks,
    columnWidth,
    metrics.compactBlockHeight,
    metrics.zoom
  );
  const blockKeyList = blockKeys(visibleBlocks, occurrences);

  const [draft, setDraft] = useState<{ startY: number; endY: number } | null>(null);

  const dragRef = useRef<{ startY: number; isDragging: boolean } | null>(null);

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    if (document.querySelector('[role="menu"]')) return;
    // Presses that belong to something else: an event block, the overflow pill, a band expander,
    // or a portaled popover (React bubbles portal events through the component tree). Filtered here,
    // not with stopPropagation() at each control: pointerdown is how Radix detects an outside
    // dismiss, so swallowing it would strand an open popover.
    const target = e.target as HTMLElement;
    if (!containerRef.current?.contains(target)) return;
    if (target.closest("[data-cal-page-id],[data-cal-no-create]")) return;
    // e.preventDefault() below suppresses the default blur, so flush any open popover's title input
    // manually; otherwise the typed title is lost and handleAutoOpenConsumed deletes the page as empty.
    (document.activeElement as HTMLElement | null)?.blur();
    e.preventDefault(); // prevent text selection during drag

    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const startY = e.clientY - rect.top;
    dragRef.current = { isDragging: false, startY };

    function onPointerMove(ev: PointerEvent) {
      if (!ev.isPrimary || !dragRef.current) return;
      const currentRect = containerRef.current?.getBoundingClientRect();
      if (!currentRect) return;
      const currentY = ev.clientY - currentRect.top;
      if (
        !dragRef.current.isDragging &&
        Math.abs(currentY - dragRef.current.startY) > DRAG_THRESHOLD
      ) {
        dragRef.current.isDragging = true;
      }
      if (dragRef.current.isDragging) {
        setDraft({
          endY: Math.max(currentY, dragRef.current.startY + minDragHeight),
          startY: dragRef.current.startY,
        });
      }
    }

    function onPointerUp(ev: PointerEvent) {
      if (!ev.isPrimary) return;
      teardown();
      if (!dragRef.current) return;

      const { isDragging, startY: pressY } = dragRef.current;
      dragRef.current = null;
      setDraft(null);

      const currentRect = containerRef.current?.getBoundingClientRect();
      const upY = currentRect ? ev.clientY - currentRect.top : pressY;
      const start = mapYToDate(pressY, day, geometry);

      if (isDragging) {
        const endY = Math.max(upY, pressY + minDragHeight);
        const end = mapYToDate(endY, day, geometry);
        void onCreatePage(day, start, end > start ? end : undefined);
      } else {
        // Only create in empty grid. `blocks` includes those collapsed into the overflow pill, so
        // clicks above or below the pill don't fire phantom pages.
        const yOccupied = blocks.some((b) => pressY >= b.top && pressY <= b.top + b.height);
        if (!yOccupied) {
          void onCreatePage(day, start);
        }
      }
    }

    function onPointerCancel(ev: PointerEvent) {
      if (!ev.isPrimary) return;
      teardown();
      dragRef.current = null;
      setDraft(null);
    }

    function teardown() {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  }

  return (
    <div
      aria-label={format(day, SPOKEN_DAY_FORMAT)}
      className={cn(
        "relative min-w-0 flex-1 border-l border-border-grid first:border-l-0",
        weekend && WEEKEND_TINT_CLASS
      )}
      role="group"
    >
      <div aria-hidden className="pointer-events-none absolute inset-0">
        {collapse.topCollapsed && (
          <div
            className="absolute inset-x-0 top-0 border-b border-border/60"
            style={{ height: geometry.topBandHeight }}
          />
        )}
        {collapse.bottomCollapsed && (
          <div
            className="absolute inset-x-0 border-t border-border/60"
            style={{ height: geometry.bottomBandHeight, top: geometry.middleEnd }}
          />
        )}
        {hours
          .filter((hour) => hour !== GRID_START_HOUR)
          .map((hour) => (
            <div
              className="absolute inset-x-0 border-t border-border-grid"
              key={hour}
              style={{ top: mapHourToY(hour, geometry) }}
            />
          ))}
      </div>

      {/* Drag-to-create is pointer-only; the keyboard equivalent is Cmd+N (Quick Add). Can't use
          role="button" here: it would nest inside the interactive page blocks rendered as children. */}
      <div
        className={cn("relative cursor-cell", isDropTarget && "bg-accent/30")}
        onPointerDown={handlePointerDown}
        ref={containerRef}
        style={{ height: metrics.gridHeight }}
      >
        {/* Lowest in the stacking order so straddling blocks and the band's `+N more` pill stay
            clickable; absorbs clicks on the empty band and expands it rather than creating a hidden-time
            event. Hover is synced via context so the whole band, gutter included, lights as one target. */}
        {collapse.topCollapsed && (
          <button
            aria-label="Expand collapsed early-morning hours"
            className={cn(
              "absolute inset-x-0 top-0",
              hoveredBand === "top" && "bg-foreground/[0.04]"
            )}
            data-cal-no-create
            onClick={(e) => {
              e.stopPropagation();
              setTopCollapsed(false);
            }}
            onMouseEnter={() => setHoveredBand("top")}
            onMouseLeave={() => setHoveredBand(null)}
            style={{ height: geometry.topBandHeight }}
            type="button"
          />
        )}
        {collapse.bottomCollapsed && (
          <button
            aria-label="Expand collapsed late-evening hours"
            className={cn("absolute inset-x-0", hoveredBand === "bottom" && "bg-foreground/[0.04]")}
            data-cal-no-create
            onClick={(e) => {
              e.stopPropagation();
              setBottomCollapsed(false);
            }}
            onMouseEnter={() => setHoveredBand("bottom")}
            onMouseLeave={() => setHoveredBand(null)}
            style={{ height: geometry.bottomBandHeight, top: geometry.middleEnd }}
            type="button"
          />
        )}

        {isCurrentWeek && isToday && <NowIndicator now={now} />}

        {draft && (
          <div
            aria-hidden
            className={cn("pointer-events-none absolute opacity-75", BAR_EDGE_CLASSES)}
            style={{
              ...chipFolderStyle(),
              height: Math.max(draft.endY - draft.startY, metrics.compactBlockHeight),
              left: 2,
              right: 2,
              top: draft.startY,
            }}
          />
        )}

        {dragGhost && (
          <div
            aria-hidden
            className="pointer-events-none absolute"
            data-drag-ghost
            style={{ height: dragGhost.height, left: 2, right: 2, top: dragGhost.top }}
          >
            <span
              className={DROP_WHEN_CLASS}
              data-below={dragGhost.top < DROP_WHEN_FLIP_PX || undefined}
              data-drop-when
            >
              {dropWhenLabel(mapYToDate(dragGhost.top, day, geometry))}
            </span>
            <div
              className={cn(
                "h-full w-full overflow-hidden opacity-80",
                BAR_EDGE_CLASSES,
                dragGhost.isCompact
                  ? "flex items-center gap-1 px-1.5"
                  : "flex flex-col items-start px-1.5 py-0.5"
              )}
              style={chipFolderStyle(dragGhost.folderColor)}
            >
              {dragGhost.isCompact ? (
                <>
                  <span
                    className={cn(
                      "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border",
                      dragGhost.isDone
                        ? "border-foreground/40 bg-foreground/10"
                        : "border-current/30"
                    )}
                  >
                    {dragGhost.isDone && <Check size={8} strokeWidth={2.5} />}
                  </span>
                  <span className="type-body-sm min-w-0 truncate font-semibold! text-(--event-ink)">
                    {dragGhost.title || "Untitled"}
                  </span>
                </>
              ) : (
                <>
                  <div className="flex w-full min-w-0 items-center gap-1">
                    <span
                      className={cn(
                        "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border",
                        dragGhost.isDone
                          ? "border-foreground/40 bg-foreground/10"
                          : "border-current/30"
                      )}
                    >
                      {dragGhost.isDone && <Check size={8} strokeWidth={2.5} />}
                    </span>
                    <p className="type-body-sm min-w-0 truncate font-semibold! text-(--event-ink)">
                      {dragGhost.title || "Untitled"}
                    </p>
                  </div>
                  {dragGhost.height >= 40 && (
                    <p className={cn("type-ui-sm mt-0.5 truncate", BLOCK_TIME_TEXT_CLASS)}>
                      {formatTimeRange(
                        mapYToDate(dragGhost.top, day, geometry),
                        mapYToDate(dragGhost.top + dragGhost.height, day, geometry)
                      )}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {visibleBlocks.map((block, i) => {
          const folderColor = block.page.folderId
            ? folderColorMap.get(block.page.folderId)
            : undefined;
          const autoOpen = autoOpenPageId === block.page.id;
          const isBeingDragged = draggingPageId === block.page.id;
          const blockWidthPx = (block.widthPct / 100) * columnWidth;
          const isMeasured = columnWidth > 0;
          const isCompactWidth = isMeasured && blockWidthPx < COMPACT_MODE_WIDTH_PX;
          const hasRoomForTitle = !isMeasured || blockWidthPx >= TITLE_MIN_WIDTH_PX * metrics.zoom;

          const resizeHeight =
            resizeGhost?.pageId === block.page.id && resizeGhost.dayIndex === dayIndex
              ? Math.max(resizeGhost.bottom - block.top, 0)
              : undefined;

          return (
            <PageBlock
              autoOpenPopover={autoOpen}
              block={block}
              folderColor={folderColor}
              hasRoomForTitle={hasRoomForTitle}
              isCompactWidth={isCompactWidth}
              isDragging={isBeingDragged}
              isSettling={settlingPageId === block.page.id}
              key={blockKeyList[i]}
              onAutoOpenConsumed={onAutoOpenConsumed}
              onAutoOpenDismissed={onAutoOpenDismissed}
              onDoubleClick={onPageDoubleClick}
              onDragStart={(_clientX, clientY) => {
                const virtual = block.page as { originalDate?: string };
                onBlockDragStart({
                  block,
                  clientY,
                  dayIndex,
                  folderColor,
                  pageId: block.page.id,
                  ...(virtual.originalDate && { originalDate: virtual.originalDate }),
                });
              }}
              onResizeStart={() => {
                const virtual = block.page as { originalDate?: string };
                onBlockResizeStart({
                  block,
                  dayIndex,
                  pageId: block.page.id,
                  ...(virtual.originalDate && { originalDate: virtual.originalDate }),
                });
              }}
              onSettled={onBlockSettled}
              {...(resizeHeight !== undefined ? { resizeHeight } : {})}
            />
          );
        })}
        {pills.map((pill) => (
          // Keyed like its first block, so ticking a page in its open list keeps the list open.
          <OverflowPill
            folderColors={folderColorMap}
            key={blockKeys(pill.blocks, occurrences)[0]}
            occurrences={occurrences}
            onOpen={onPageDoubleClick}
            pill={pill}
          />
        ))}

        {topCollapsed.length > 0 && (
          <OverflowPill
            folderColors={folderColorMap}
            occurrences={occurrences}
            onOpen={onPageDoubleClick}
            pill={makeCollapsedBandPill(topCollapsed, 0, geometry.topBandHeight, "top")}
          />
        )}
        {bottomCollapsed.length > 0 && (
          <OverflowPill
            folderColors={folderColorMap}
            occurrences={occurrences}
            onOpen={onPageDoubleClick}
            pill={makeCollapsedBandPill(
              bottomCollapsed,
              geometry.middleEnd,
              geometry.bottomBandHeight,
              "bottom"
            )}
          />
        )}
      </div>
    </div>
  );
}
