import type { MonthCellEvent, PageSummary, VirtualOccurrence } from "@pikos/core";
import { DEFAULT_EVENT_COLOR, formatClockTime, isOpen } from "@pikos/core";

import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { SyncSourceIcon } from "@/shared/components/SyncSourceIcon";
import { RepeatMark, TaskCheckbox } from "@/shared/components/TaskCheckbox";

import { useBlockHighlight } from "../hooks/useBlockHighlight";
import { useCalendarBlockPopover } from "../hooks/useCalendarBlockPopover";
import { useRecurringActions } from "../hooks/useRecurringActions";
import { useShownBlock } from "../hooks/useShownBlock";
import { beginDragThreshold } from "../utils/beginDragThreshold";
import {
  BLOCK_TIME_TEXT_CLASS,
  CHIP_BASE_CLASSES,
  chipFolderStyle,
  CLOSED_BLOCK_CLASS,
  CONTINUES_BEFORE_CLASS,
} from "../utils/calendarColors";
import { BlockDeleteShortcut } from "./BlockDeleteShortcut";
import { BlockPopoverContent } from "./BlockPopoverContent";
import { PageBlockPopover } from "./PageBlockPopover";
import { VirtualPageBlockPopover } from "./VirtualPageBlockPopover";

interface MonthEventChipProps {
  event: MonthCellEvent;
  folderColor: string | undefined;
  /** Dimmed while it is carried to another day. */
  isBeingDragged: boolean;
  onDoubleClick: (pageId: string) => void;
  /** Past the drag threshold, with where the press began, so the grid knows the day grabbed. */
  onDragStart: (args: {
    eventKey: string;
    grabX: number;
    grabY: number;
    page: PageSummary;
  }) => void;
  /** Its first day is drawn in an earlier row, whose bar carries the checkbox. */
  startShownAbove: boolean;
  width?: string | undefined;
}

/**
 * One event inside a month cell: click for its popover, double-click to open it, and a drag to
 * move it to another day. No resize, since a month cell has no hours to stretch over. The popover
 * pair and recurring/synced routing are the week grid's code path.
 */
export function MonthEventChip({
  event,
  folderColor,
  isBeingDragged,
  onDoubleClick,
  onDragStart,
  startShownAbove,
  width,
}: MonthEventChipProps) {
  "use no memo";

  const { continuesAfter, continuesBefore, isAllDay, page, startDate } = event;
  const { deleteBlock, isVirtual, showsCheckbox, skipBlock, toggleStatus } =
    useRecurringActions(page);
  const shown = useShownBlock(page, folderColor);
  const { highlightRef, isHighlighted } = useBlockHighlight([page]);

  const {
    handleClick,
    handlePopoverOpenChange,
    markDragging,
    popoverOpen,
    setPopoverOpen,
    suppressPendingClick,
  } = useCalendarBlockPopover({ onDoubleClick: () => onDoubleClick(page.id) });

  // The hook already no-ops; this stops the cursor advertising a move that can't happen.
  const locked = page.scheduleLocked;

  function handlePointerDown(e: React.PointerEvent) {
    if (!e.isPrimary || e.button !== 0 || locked) return;
    e.preventDefault();
    const grabX = e.clientX;
    const grabY = e.clientY;
    beginDragThreshold(grabX, grabY, {
      onCrossed: () => {
        suppressPendingClick();
        setPopoverOpen(false);
        markDragging();
        onDragStart({ eventKey: event.key, grabX, grabY, page });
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

  function handleDelete() {
    setPopoverOpen(false);
    deleteBlock();
  }

  const isClosed = !isOpen(page);
  // Only a timed chip that starts on this very day shows a time — a
  // continuation cell's start time belongs to an earlier day.
  const timeLabel =
    !isAllDay && !continuesBefore
      ? formatClockTime(startDate.getHours(), startDate.getMinutes())
      : null;
  const title = shown.page.title || "Untitled";
  const repeats = shown.repeats;
  const spokenTitle = timeLabel ? `${title} ${timeLabel}` : title;
  const label = repeats ? `${spokenTitle}, ${repeats}` : spokenTitle;

  return (
    <Popover onOpenChange={handlePopoverOpenChange} open={popoverOpen}>
      <PopoverTrigger asChild>
        <button
          aria-label={label}
          className={cn(
            "relative flex w-full cursor-default! items-center gap-1",
            CHIP_BASE_CLASSES,
            isClosed && CLOSED_BLOCK_CLASS,
            isHighlighted && "animate-highlight-flash",
            isBeingDragged && "opacity-40",
            // Square ends say the event carries on into the previous or next week row.
            continuesBefore && CONTINUES_BEFORE_CLASS,
            continuesAfter && "rounded-tr-none rounded-br-none"
          )}
          onClick={handleClick}
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={handlePointerDown}
          ref={highlightRef}
          style={{ ...chipFolderStyle(shown.folderColor), width }}
        >
          {!startShownAbove &&
            (showsCheckbox ? (
              <TaskCheckbox
                as="span"
                borderColor={shown.folderColor ?? DEFAULT_EVENT_COLOR}
                completedAt={page.completedAt}
                onChange={handleCheckboxClick}
                onSkip={handleCheckboxSkip}
                size="xs"
                status={page.status}
              />
            ) : (
              <RepeatMark className={BLOCK_TIME_TEXT_CLASS} size="xs" />
            ))}
          <span className="min-w-0 truncate text-left">{shown.page.title || "Untitled"}</span>
          {shown.isRepeatTyped && (
            <RepeatMark className={cn("ml-auto", BLOCK_TIME_TEXT_CLASS)} size="xs" />
          )}
          <SyncSourceIcon className="ml-auto h-3 w-3 shrink-0" syncState={page.syncState} />
        </button>
      </PopoverTrigger>
      <BlockPopoverContent
        align="start"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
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
