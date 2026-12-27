import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Folder, PagePriority, PageSummary, RowDateTone } from "@pikos/core";
import {
  formatDateRange,
  formatLongDate,
  formatNowUntil,
  formatPageDate,
  isAllDayIso,
  isOpen,
  nowUntil,
  pageActions,
  parseLocalISO,
  PRIORITY_CHECKBOX_COLORS,
  rowDateTone,
  viewerEnd,
  viewerStart,
} from "@pikos/core";
import { Repeat2 } from "lucide-react";
import type React from "react";
import { useRef } from "react";

import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { LIST_ROW_BOX, LIST_ROW_PADDING } from "@/shared/components/listRow";
import { PageRowMenu } from "@/shared/components/PageRowMenu";
import { PageRowPicker } from "@/shared/components/PageRowPicker";
import { RollingCount } from "@/shared/components/RollingCount";
import { SyncSourceIcon } from "@/shared/components/SyncSourceIcon";
import { TaskCheckbox } from "@/shared/components/TaskCheckbox";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";
import { useUI } from "@/shared/context/UIContext";
import { useInlineRename } from "@/shared/hooks/useInlineRename";
import { useNow } from "@/shared/hooks/useNow";
import type { SendDay } from "@/shared/hooks/usePageRowActions";
import { useRowPicker } from "@/shared/hooks/useRowPicker";
import { markHiddenContent } from "@/shared/utils/markHiddenContent";
import { usePrefetchOnHover } from "@/shared/viewCache/usePrefetchOnHover";

import { useDropSettle } from "../hooks/useDropSettle";

interface PageListItemProps {
  page: PageSummary;
  isActive: boolean;
  /** The list's one amber date: its next open page due today. */
  isNextDue?: boolean;
  isSelected: boolean;
  isRenaming: boolean;
  folders: Folder[];
  onClearDate?: () => void;
  onSelect: (e: React.MouseEvent) => void;
  onRenameStart: () => void;
  /** On in the date views, where rows from every folder sit together. */
  showsFolder?: boolean;
  /** How many pages this row's context menu acts on: its selection, or 1. The menu must say what a click will do, and Delete is in it. */
  menuActsOn?: number;
  onRenameChange?: (title: string) => void;
  onRenameCommit: (title: string) => void;
  onRenameCancel: () => void;
  onDelete: () => void;
  onMoveToFolder: (folderId: string | null) => void;
  onMoveUp?: (() => void) | undefined;
  onMoveDown?: (() => void) | undefined;
  onToggleStatus: () => void;
  /** Lets the page go, or every open page in the selection the row is part of. */
  onSkip: () => void;
  onCompleteSelection: () => void;
  onPriorityChange: (priority: PagePriority) => void;
  onSendToDay: (day: SendDay) => void;
  onStopRepeating: () => void;
}

export function PageListItem({
  folders,
  isActive,
  isNextDue = false,
  isRenaming,
  isSelected,
  menuActsOn = 1,
  onClearDate,
  onCompleteSelection,
  onDelete,
  onMoveDown,
  onMoveToFolder,
  onMoveUp,
  onPriorityChange,
  onRenameCancel,
  onRenameChange: _onRenameChange,
  onRenameCommit,
  onRenameStart,
  onSelect,
  onSendToDay,
  onSkip,
  onStopRepeating,
  onToggleStatus,
  page,
  showsFolder = false,
}: PageListItemProps) {
  const prefetch = usePrefetchOnHover(page.id);
  const { attributes, isDragging, listeners, setNodeRef, transform } = useSortable({
    attributes: { role: "link" },
    data: { type: "page" },
    disabled: isRenaming,
    id: page.id,
    transition: null,
  });
  const dropSettle = useDropSettle(isDragging);
  const { contextMenuContentProps, inputRef, prepareRenameFromMenu } = useInlineRename(isRenaming);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const rowPicker = useRowPicker();
  const { openPage } = useUI();
  const { density } = useInterfaceSettings();
  const showSubtitle = density !== "compact" && Boolean(page.subtitle);
  const canPickDate = pageActions(page).some((a) => a.id === "pick-date" && a.offered);
  const folder = showsFolder ? folders.find((f) => f.id === page.folderId) : undefined;

  const now = useNow();
  const title = page.title || "Untitled";
  const isClosed = !isOpen(page);
  const date = page.scheduledStart ? rowDate(page, isClosed, now) : undefined;
  const rowName = [title, date?.spoken, isClosed ? page.status : undefined]
    .filter(Boolean)
    .join(", ");

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          aria-current={isActive ? "true" : undefined}
          aria-label={rowName}
          data-active={isActive ? "true" : undefined}
          data-page-id={page.id}
          data-page-list-item
          ref={(el) => {
            setNodeRef(el);
            rowRef.current = el;
          }}
          style={{
            opacity: isDragging ? 0 : 1,
            transform: CSS.Transform.toString(transform),
          }}
          {...attributes}
          {...listeners}
          {...prefetch}
          // A link, over dnd-kit's button or a listbox option: those roles make their children
          // presentational, which hides the checkbox and date and trips axe's nested-interactive.
          // No keyboard sensor is wired, so dnd-kit's "sortable" role and pick-up instructions would
          // describe a drag the keyboard can't do.
          aria-describedby={undefined}
          aria-roledescription={undefined}
          className={cn(
            // eslint-disable-next-line pikos/no-bare-outline-none -- the active row shows keyboard focus with its selected background
            "flex items-start outline-none select-none",
            LIST_ROW_BOX,
            LIST_ROW_PADDING[density],
            density === "compact" ? "gap-2" : "gap-3",
            isActive
              ? "bg-surface-row-selected text-accent-foreground"
              : isSelected
                ? "bg-surface-row-selected/50 text-accent-foreground"
                : "hover:bg-surface-row-hover",
            dropSettle.isSettling && "animate-row-settle"
          )}
          data-page-item
          data-selected={isSelected ? "true" : undefined}
          onAnimationEnd={dropSettle.onAnimationEnd}
          onClick={isRenaming ? undefined : onSelect}
          onDoubleClick={(e) => {
            e.stopPropagation();
            // Synced mirror: title is calendar-owned; the backend rejects the write.
            if (page.scheduleLocked) return;
            onRenameStart();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !isRenaming) {
              e.preventDefault();
              openPage(page.id);
              // Defer focus to let the editor mount/update
              requestAnimationFrame(() => {
                const editor = document.querySelector<HTMLElement>(".editor-content");
                editor?.focus();
              });
            }
          }}
          role="link"
          tabIndex={isActive ? 0 : -1}
        >
          {/* Border color encodes priority while it's open. Centred on the title's line, not the row's top
              edge: the row is `items-start`, so a two-line row keeps the box beside the title instead of
              floating to the middle. */}
          <span className="type-body flex h-[1em] shrink-0 items-center leading-none">
            <TaskCheckbox
              borderColor={isOpen(page) ? PRIORITY_CHECKBOX_COLORS[page.priority] : undefined}
              onChange={() => onToggleStatus()}
              onSkip={onSkip}
              pageTitle={title}
              size="lg"
              status={page.status}
            />
          </span>

          <div className="min-w-0 flex-1">
            <div
              className={cn("flex justify-between gap-2", date ? "items-baseline" : "items-center")}
            >
              <div className="min-w-0 flex-1">
                <span
                  className={cn(
                    // Padded, with the row's height kept, so the clip spares descenders.
                    // eslint-disable-next-line pikos/no-bare-outline-none -- the title is edited in place here, where the caret shows focus
                    "type-body -my-[0.2em] block py-[0.2em] leading-none font-medium! transition-[color] outline-none",
                    isRenaming
                      ? "cursor-text overflow-hidden whitespace-nowrap caret-foreground data-[more-left]:mask-l-from-[calc(100%-16px)] data-[more-right]:mask-r-from-[calc(100%-16px)]"
                      : "truncate",
                    isClosed && !isRenaming && "text-subtle"
                  )}
                  contentEditable={isRenaming}
                  data-row-title
                  key={isRenaming ? "editing" : "display"}
                  onBlur={
                    isRenaming
                      ? (e) => {
                          const trimmed = e.currentTarget.textContent?.trim() ?? "";
                          if (trimmed) onRenameCommit(trimmed);
                          else onRenameCancel();
                        }
                      : undefined
                  }
                  onClick={isRenaming ? (e) => e.stopPropagation() : undefined}
                  onKeyDown={
                    isRenaming
                      ? (e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            e.currentTarget.blur();
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            onRenameCancel();
                          }
                        }
                      : undefined
                  }
                  onPaste={
                    isRenaming
                      ? (e) => {
                          e.preventDefault();
                          const text = e.clipboardData.getData("text/plain").replace(/\n/g, " ");
                          document.execCommand("insertText", false, text);
                        }
                      : undefined
                  }
                  ref={(el) => {
                    inputRef.current = el;
                    return isRenaming ? markHiddenContent(el) : undefined;
                  }}
                  role={isRenaming ? "textbox" : undefined}
                  suppressContentEditableWarning
                >
                  {title}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {page.isRecurring && (
                  <Repeat2 aria-label="Repeat" className="h-3 w-3 text-subtle" role="img" />
                )}
                <SyncSourceIcon className="h-3 w-3" syncState={page.syncState} />
                {date &&
                  (() => {
                    const { end, label, spoken, start, tooltip } = date;
                    const tone = rowDateTone(start, end, isClosed, isNextDue, now);
                    const hoverText = page.scheduleLocked
                      ? `${tooltip} · Its calendar sets this date`
                      : tooltip;

                    return (
                      <button
                        aria-disabled={canPickDate ? undefined : true}
                        aria-haspopup={canPickDate ? "dialog" : undefined}
                        aria-label={`Date: ${spoken}, ${title}`}
                        className={cn(
                          "shrink-0 self-baseline text-sm leading-none font-medium tabular-nums",
                          canPickDate && "hover:opacity-80",
                          ROW_DATE_TONE_CLASS[tone]
                        )}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (canPickDate) rowPicker.show("pick-date", e.currentTarget);
                        }}
                        tabIndex={-1}
                        title={hoverText}
                        type="button"
                      >
                        {page.isRecurring && tone !== "now" ? (
                          // A tick moves a repeating page on to its next date, which rolls in as a
                          // count does; padded so the roll's clip spares descenders.
                          <RollingCount
                            className="-my-[0.2em] py-[0.2em]"
                            label={label}
                            value={parseLocalISO(start).getTime()}
                          />
                        ) : (
                          label
                        )}
                      </button>
                    );
                  })()}
                {folder && (
                  <span
                    aria-label={`In ${folder.name}`}
                    className="h-2 w-2 shrink-0 rounded-sm"
                    role="img"
                    style={{ backgroundColor: folder.color ?? "var(--text-tertiary)" }}
                  />
                )}
              </div>
            </div>
            {showSubtitle && (
              <p className="mt-[calc(2px*var(--ui-text-scale,1))] truncate text-sm text-subtle">
                {page.subtitle}
              </p>
            )}
          </div>
        </div>
      </ContextMenuTrigger>

      <PageRowMenu
        actsOn={menuActsOn}
        folders={folders}
        onClearDate={onClearDate}
        onCloseAutoFocus={(e) => {
          contextMenuContentProps.onCloseAutoFocus(e);
          rowPicker.openRequested(rowRef.current);
        }}
        onCompleteSelection={onCompleteSelection}
        onDelete={onDelete}
        onMoveDown={onMoveDown}
        onMoveToFolder={onMoveToFolder}
        onMoveUp={onMoveUp}
        onOpenPicker={rowPicker.request}
        onPriorityChange={onPriorityChange}
        onRename={() => prepareRenameFromMenu(onRenameStart)}
        onSendToDay={onSendToDay}
        onSkip={onSkip}
        onStopRepeating={onStopRepeating}
        onToggleStatus={onToggleStatus}
        page={page}
      />
      {rowPicker.open && (
        <PageRowPicker onClose={rowPicker.close} page={page} picker={rowPicker.open} />
      )}
    </ContextMenu>
  );
}

/** The row's date as the viewer reads it. A synced event's stored time is its source calendar's,
 *  so a London 5pm meeting would otherwise read as upcoming long after it happened here. An open
 *  page on now shows "Now" and is spoken with its end, as its chip reads. */
function rowDate(page: PageSummary, isClosed: boolean, now: Date) {
  const start = viewerStart(page)!;
  const end = viewerEnd(page);
  // A multi-day all-day span shows the explicit range; timed events and a missing or equal end use the single date.
  const isAllDaySpan =
    isAllDayIso(start) && typeof end === "string" && isAllDayIso(end) && end > start;
  const single = formatPageDate(start, now);
  const until = isClosed ? null : nowUntil(start, end, now);

  if (until) {
    return { ...single, end, label: "Now", spoken: formatNowUntil(until, now), start };
  }

  if (!isAllDaySpan) return { ...single, end, spoken: single.label, start };

  const label = formatDateRange(start, end);
  return {
    end,
    label,
    spoken: label,
    start,
    tooltip: `${single.tooltip} – ${formatLongDate(parseLocalISO(end))}`,
  };
}

const ROW_DATE_TONE_CLASS: Record<RowDateTone, string> = {
  next: "text-due-soon",
  now: "text-now font-semibold",
  overdue: "text-overdue",
  quiet: "text-subtle",
};
