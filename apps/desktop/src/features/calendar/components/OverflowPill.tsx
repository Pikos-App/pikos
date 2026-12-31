import type {
  CalendarBlock,
  OverflowPill as OverflowPillData,
  VirtualOccurrence,
} from "@pikos/core";
import { DEFAULT_EVENT_COLOR, formatTimeRange, isOpen } from "@pikos/core";
import { Repeat2 } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { SyncSourceIcon } from "@/shared/components/SyncSourceIcon";
import { RepeatMark, TaskCheckbox } from "@/shared/components/TaskCheckbox";

import { useBlockHighlight } from "../hooks/useBlockHighlight";
import { useCalendarBlockPopover } from "../hooks/useCalendarBlockPopover";
import { useRecurringActions } from "../hooks/useRecurringActions";
import { useShownBlock } from "../hooks/useShownBlock";
import { blockKeys } from "../utils/blockKeys";
import { timedBlockLabel } from "../utils/blockLabel";
import { chipFolderStyle, CLOSED_BLOCK_CLASS } from "../utils/calendarColors";
import { BlockDeleteShortcut } from "./BlockDeleteShortcut";
import { BlockPopoverContent } from "./BlockPopoverContent";
import { CalendarBlockMenu } from "./CalendarBlockMenu";
import { PageBlockPopover } from "./PageBlockPopover";
import { VirtualPageBlockPopover } from "./VirtualPageBlockPopover";

interface OverflowPillProps {
  pill: OverflowPillData;
  folderColors: Map<string, string>;
  /** The key each done copy takes over from its open occurrence, from `occurrenceKeys`. */
  occurrences: Map<string, string>;
  onOpen: (pageId: string) => void;
}

/** What a pill and its list call their pages: "3 more at 9am", or "3 more" for a collapsed band. */
function moreLabel(pill: OverflowPillData): string {
  const count = pill.blocks.length;
  return pill.when ? `${count} more ${pill.when}` : `${count} more`;
}

export function OverflowPill({ folderColors, occurrences, onOpen, pill }: OverflowPillProps) {
  "use no memo";

  const pages = pill.blocks.map((b) => b.page);
  const { highlightRef, isHighlighted } = useBlockHighlight(pages);
  const count = pill.blocks.length;
  const titles = pages.map((p) => p.title || "Untitled").join(", ");
  const noun = count === 1 ? "page" : "pages";
  const spokenWhen = pill.when ? ` ${pill.when}` : "";
  // Keyed as their blocks are, so a ticked row stays the same element and fades where it is.
  const rowKeys = blockKeys(pill.blocks, occurrences);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          aria-label={`${count} more ${noun}${spokenWhen}: ${titles}`}
          className={cn(
            "absolute z-30 flex items-center justify-center overflow-hidden select-none",
            "type-ui-sm border border-dashed border-border-control bg-background px-1 pb-px leading-none whitespace-nowrap text-subtle tabular-nums",
            "transition-colors hover:bg-accent hover:text-foreground",
            "focus-ring",
            isHighlighted && "animate-highlight-flash"
          )}
          data-cal-no-create
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          ref={highlightRef}
          style={{
            height: pill.height,
            left: `${pill.leftPct}%`,
            top: pill.top,
            width: `${pill.widthPct}%`,
          }}
        >
          +{count}
          {!pill.countOnly && ` ${pill.when ?? "more"}`}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-1.5" side="bottom" sideOffset={4}>
        <div className="type-ui-sm px-2 py-1 text-subtle">{moreLabel(pill)}</div>
        <div aria-label={moreLabel(pill)} className="flex flex-col" data-overflow-list role="group">
          {pill.blocks.map((block, i) => (
            <OverflowRow
              block={block}
              folderColor={block.page.folderId ? folderColors.get(block.page.folderId) : undefined}
              key={rowKeys[i]}
              onOpen={onOpen}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface OverflowRowProps {
  block: CalendarBlock;
  folderColor: string | undefined;
  onOpen: (pageId: string) => void;
}

/** Moves focus to the row `step` away in the same list, stopping at either end. */
function focusRow(from: HTMLElement, step: 1 | -1) {
  const rows = [
    ...(from
      .closest("[data-overflow-list]")
      ?.querySelectorAll<HTMLElement>("[data-overflow-row]") ?? []),
  ];
  rows[rows.indexOf(from) + step]?.focus();
}

/** One folded page in the overflow list, acting as its block would: tick, popover, menu, open. */
function OverflowRow({ block, folderColor, onOpen }: OverflowRowProps) {
  "use no memo";

  const { endDate, page, startDate } = block;
  const { deleteBlock, isVirtual, showsCheckbox, skipBlock, toggleStatus } =
    useRecurringActions(page);
  const shown = useShownBlock(page, folderColor);
  const {
    handleClick,
    handlePopoverOpenChange,
    popoverOpen,
    setPopoverOpen,
    suppressPendingClick,
  } = useCalendarBlockPopover({ onDoubleClick: () => onOpen(page.id) });
  const isClosed = !isOpen(page);
  const time = formatTimeRange(startDate, endDate);
  const label = timedBlockLabel(shown.page, startDate, time, shown.repeats);

  function handleKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    const isDelete = e.key === "Backspace" && (e.metaKey || e.ctrlKey);
    const isArrow = e.key === "ArrowDown" || e.key === "ArrowUp";
    const isOurs = e.key === " " || e.key === "Enter" || isDelete || isArrow;
    if (!isOurs) return;

    // The list's keys, not the page list's behind it.
    e.preventDefault();
    e.stopPropagation();
    if (e.key === " " && e.shiftKey && isOpen(page)) skipBlock();
    else if (e.key === " " && showsCheckbox) toggleStatus();
    if (e.key === "Enter") onOpen(page.id);
    if (isDelete) deleteBlock();
    if (isArrow) focusRow(e.currentTarget, e.key === "ArrowDown" ? 1 : -1);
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

  return (
    <Popover onOpenChange={handlePopoverOpenChange} open={popoverOpen}>
      <CalendarBlockMenu
        onOpen={() => {
          suppressPendingClick();
          setPopoverOpen(false);
        }}
        onRename={() => setPopoverOpen(true)}
        page={page}
      >
        <PopoverTrigger asChild>
          <button
            aria-label={label}
            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left outline-none select-none hover:bg-accent focus-visible:bg-accent"
            data-overflow-row
            onClick={handleClick}
            onKeyDown={handleKeyDown}
            onMouseDown={(e) => e.stopPropagation()}
            type="button"
          >
            <span
              className={cn(
                "flex min-w-0 flex-1 items-center gap-2",
                isClosed && CLOSED_BLOCK_CLASS
              )}
            >
              {showsCheckbox ? (
                <TaskCheckbox
                  as="span"
                  borderColor={shown.folderColor ?? DEFAULT_EVENT_COLOR}
                  completedAt={page.completedAt}
                  onChange={handleCheckboxClick}
                  onSkip={handleCheckboxSkip}
                  size="sm"
                  status={page.status}
                />
              ) : (
                <RepeatMark className="text-subtle" size="sm" />
              )}
              <span
                aria-hidden
                className="w-[3px] shrink-0 self-stretch rounded-full bg-(--event-color)"
                style={chipFolderStyle(shown.folderColor)}
              />
              <span className="type-body-sm min-w-0 flex-1 truncate font-medium! text-foreground">
                {shown.page.title || "Untitled"}
              </span>
              {(page.isRecurring || shown.isRepeatTyped) && showsCheckbox && (
                <Repeat2 aria-hidden className="size-3 shrink-0 text-subtle" strokeWidth={2} />
              )}
              <SyncSourceIcon className="h-3 w-3 shrink-0" syncState={page.syncState} />
              <span className="type-ui-sm shrink-0 text-subtle tabular-nums">{time}</span>
            </span>
          </button>
        </PopoverTrigger>
      </CalendarBlockMenu>
      <BlockPopoverContent align="start" side="right" sideOffset={8}>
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
