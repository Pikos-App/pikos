import type { AllDayBar as AllDayBarData, VirtualOccurrence } from "@pikos/core";
import { DEFAULT_EVENT_COLOR, isOpen } from "@pikos/core";
import type { CSSProperties } from "react";

import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { SyncSourceIcon } from "@/shared/components/SyncSourceIcon";
import { RepeatMark, TaskCheckbox } from "@/shared/components/TaskCheckbox";
import { useCalendarSettings } from "@/shared/context/CalendarSettingsContext";

import { useBlockHighlight } from "../hooks/useBlockHighlight";
import { useCalendarBlockPopover } from "../hooks/useCalendarBlockPopover";
import { useRecurringActions } from "../hooks/useRecurringActions";
import { useShownBlock } from "../hooks/useShownBlock";
import { beginDragThreshold } from "../utils/beginDragThreshold";
import { allDayBarLabel } from "../utils/blockLabel";
import {
  BLOCK_TIME_TEXT_CLASS,
  CHIP_BASE_CLASSES,
  chipFolderStyle,
  CLOSED_BLOCK_CLASS,
  CONTINUES_BEFORE_CLASS,
} from "../utils/calendarColors";
import { BlockDeleteShortcut } from "./BlockDeleteShortcut";
import { BlockPopoverContent } from "./BlockPopoverContent";
import { CalendarBlockMenu } from "./CalendarBlockMenu";
import { PageBlockPopover } from "./PageBlockPopover";
import { VirtualPageBlockPopover } from "./VirtualPageBlockPopover";

export interface AllDayBarProps {
  autoOpenPopover?: boolean;
  bar: AllDayBarData;
  draggingPageId: string | null;
  folderColor: string | undefined;
  onAutoOpenConsumed?: () => void;
  onAutoOpenDismissed?: () => void;
  onDoubleClick: (pageId: string) => void;
  onDragStart: (info: {
    folderColor: string | undefined;
    pageId: string;
    originalDate?: string;
  }) => void;
  onEdgeResizeStart?: (info: {
    clientX: number;
    clientY: number;
    edge: "start" | "end";
    pageId: string;
    originalDate?: string;
  }) => void;
  /** Absolute-positioning style from the parent, so the bar stays ignorant of column-count math. */
  position: CSSProperties;
}

/**
 * One absolute-positioned bar per all-day event segment. A 4-day event is one element spanning
 * 4 columns, so cross-segment hover is a native `:hover` and only one popover exists per event.
 */
export function AllDayBar({
  autoOpenPopover,
  bar,
  draggingPageId,
  folderColor,
  onAutoOpenConsumed,
  onAutoOpenDismissed,
  onDoubleClick,
  onDragStart,
  onEdgeResizeStart,
  position,
}: AllDayBarProps) {
  "use no memo";

  const { continuesLeft, continuesRight, page } = bar;
  const { deleteBlock, isVirtual, showsCheckbox, skipBlock, toggleStatus } =
    useRecurringActions(page);
  const shown = useShownBlock(page, folderColor);
  const { metrics } = useCalendarSettings();
  const { highlightRef, isHighlighted } = useBlockHighlight([page]);
  // The bar's height is the strip's row geometry, so its contents cannot exceed it
  // — the same ceiling a timed block puts on its own checkbox.
  const barContentMaxPx = Math.max(metrics.allDayBarHeight - 2, 1);

  const {
    handleClick,
    handlePopoverOpenChange,
    markDragging,
    popoverOpen,
    setPopoverOpen,
    suppressPendingClick,
  } = useCalendarBlockPopover({
    autoOpenPopover: autoOpenPopover ?? false,
    onAutoOpenConsumed,
    onAutoOpenDismissed,
    onDoubleClick: () => onDoubleClick(page.id),
  });

  // The hooks already no-op; this stops the cursor advertising a move or resize that can't happen.
  const locked = page.scheduleLocked;

  function handlePointerDown(e: React.PointerEvent) {
    if (!e.isPrimary || e.button !== 0) return;
    // No stopPropagation: nothing above the bars overlay starts a gesture, and
    // pointerdown is what Radix listens on to dismiss another open popover
    // from outside — swallowing it would strand that one open.
    if (locked) return;
    e.preventDefault();
    const virtual = page as { originalDate?: string };
    beginDragThreshold(e.clientX, e.clientY, {
      onCrossed: () => {
        suppressPendingClick();
        setPopoverOpen(false);
        markDragging();
        onDragStart({
          folderColor,
          pageId: page.id,
          ...(virtual.originalDate && { originalDate: virtual.originalDate }),
        });
      },
    });
  }

  function handleCheckboxClick(e: React.MouseEvent) {
    e.stopPropagation();
    suppressPendingClick();
    toggleStatus();
  }

  function handleCheckboxSkip(e: React.MouseEvent) {
    e.stopPropagation();
    suppressPendingClick();
    skipBlock();
  }

  function handleMenuOpen() {
    suppressPendingClick();
    setPopoverOpen(false);
  }

  function handleDelete() {
    setPopoverOpen(false);
    deleteBlock();
  }

  function startEdgeResize(edge: "start" | "end") {
    return (e: React.PointerEvent) => {
      if (!e.isPrimary || e.button !== 0) return;
      // The handle is inside the chip: without this its move drag also arms,
      // and the losing reschedule collapses the span to a single day.
      e.stopPropagation();
      e.preventDefault();
      setPopoverOpen(false);
      suppressPendingClick();
      markDragging();
      const virtual = page as { originalDate?: string };
      onEdgeResizeStart?.({
        clientX: e.clientX,
        clientY: e.clientY,
        edge,
        pageId: page.id,
        ...(virtual.originalDate && { originalDate: virtual.originalDate }),
      });
    };
  }

  const isClosed = !isOpen(page);
  const isBeingDragged = draggingPageId === page.id;
  const chipStyle = chipFolderStyle(shown.folderColor);
  // Edge handles only appear on a real (non-continuation) boundary, so a
  // multi-week event that crosses into this view has no left handle here —
  // extending across weeks goes through the popover's date picker.
  const showLeftEdgeHandle = !continuesLeft && !!onEdgeResizeStart && !isVirtual && !locked;
  const showRightEdgeHandle = !continuesRight && !!onEdgeResizeStart && !isVirtual && !locked;

  return (
    <Popover onOpenChange={handlePopoverOpenChange} open={popoverOpen}>
      <CalendarBlockMenu onOpen={handleMenuOpen} onRename={() => setPopoverOpen(true)} page={page}>
        <PopoverTrigger asChild>
          <button
            aria-label={allDayBarLabel(shown.page, shown.repeats)}
            className={cn(
              "pointer-events-auto absolute flex cursor-default! items-center gap-1",
              CHIP_BASE_CLASSES,
              isClosed && CLOSED_BLOCK_CLASS,
              isHighlighted && "animate-highlight-flash",
              isBeingDragged && "opacity-40",
              continuesLeft && CONTINUES_BEFORE_CLASS,
              continuesRight && "rounded-tr-none rounded-br-none"
            )}
            onClick={handleClick}
            onPointerDown={handlePointerDown}
            ref={highlightRef}
            style={{ ...chipStyle, ...position }}
          >
            {showsCheckbox ? (
              <TaskCheckbox
                as="span"
                borderColor={shown.folderColor ?? DEFAULT_EVENT_COLOR}
                completedAt={page.completedAt}
                maxPx={barContentMaxPx}
                onChange={handleCheckboxClick}
                onSkip={handleCheckboxSkip}
                size="sm"
                status={page.status}
              />
            ) : (
              <RepeatMark className={BLOCK_TIME_TEXT_CLASS} maxPx={barContentMaxPx} size="sm" />
            )}
            <span className="min-w-0 truncate text-left">{shown.page.title || "Untitled"}</span>
            {shown.isRepeatTyped && (
              <RepeatMark
                className={cn("ml-auto", BLOCK_TIME_TEXT_CLASS)}
                maxPx={barContentMaxPx}
                size="xs"
              />
            )}
            <SyncSourceIcon className="ml-auto h-3 w-3" syncState={page.syncState} />
            {showLeftEdgeHandle && (
              <span
                aria-hidden
                className="absolute inset-y-0 left-0 w-1 cursor-ew-resize! touch-none"
                data-resize-edge="start"
                onPointerDown={startEdgeResize("start")}
              />
            )}
            {showRightEdgeHandle && (
              <span
                aria-hidden
                className="absolute inset-y-0 right-0 w-1 cursor-ew-resize! touch-none"
                data-resize-edge="end"
                onPointerDown={startEdgeResize("end")}
              />
            )}
          </button>
        </PopoverTrigger>
      </CalendarBlockMenu>
      <BlockPopoverContent
        align="start"
        onClick={(e) => e.stopPropagation()}
        side="bottom"
        sideOffset={4}
      >
        {isVirtual ? (
          <VirtualPageBlockPopover
            onClose={() => setPopoverOpen(false)}
            onDelete={handleDelete}
            page={page as VirtualOccurrence}
          />
        ) : (
          <PageBlockPopover
            onClose={() => setPopoverOpen(false)}
            onDelete={handleDelete}
            onRemoveDate={() => setPopoverOpen(false)}
            page={page}
          />
        )}
        {popoverOpen && <BlockDeleteShortcut onDelete={handleDelete} />}
      </BlockPopoverContent>
    </Popover>
  );
}
