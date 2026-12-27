import type { Folder, PageActionId, PagePriority, PageSummary } from "@pikos/core";
import { isOpen, pageActions, PRIORITY_COLORS, rruleEditWouldDegrade } from "@pikos/core";
import {
  ArrowDown,
  ArrowUp,
  Ban,
  CalendarDays,
  CircleCheck,
  CircleMinus,
  Download,
  Flag,
  Hash,
  Pencil,
  RotateCcw,
  Sun,
  Sunrise,
  Trash2,
} from "lucide-react";

import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { MenuItemCheck } from "@/shared/components/MenuItemCheck";
import { MoveToFolderSub } from "@/shared/components/MoveToFolderSub";
import { ALL_PRIORITIES, PRIORITY_CONFIG } from "@/shared/components/PriorityDropdown";
import { RepeatSub } from "@/shared/components/RepeatSub";
import { usePages } from "@/shared/context/PagesContext";
import { useExportPage } from "@/shared/hooks/useExportPage";
import type { SendDay } from "@/shared/hooks/usePageRowActions";
import type { RowPickerKind } from "@/shared/hooks/useRowPicker";

interface PageRowMenuProps {
  page: PageSummary;
  folders: Folder[];
  actsOn: number;
  onCloseAutoFocus: (e: Event) => void;
  /** Finishes every open page in the selection, the menu's Complete when it acts on several.
   *  Absent where the menu only ever acts on one page. */
  onCompleteSelection?: (() => void) | undefined;
  onToggleStatus: () => void;
  /** Lets the page go; on a selection, every open page in it. */
  onSkip: () => void;
  onSendToDay: (day: SendDay) => void;
  onPriorityChange: (priority: PagePriority) => void;
  onMoveToFolder: (folderId: string | null) => void;
  onStopRepeating: () => void;
  onOpenPicker: (kind: RowPickerKind) => void;
  onRename: () => void;
  /** Absent where the list can't clear a date, which withholds No date. */
  onClearDate?: (() => void) | undefined;
  onDelete: () => void;
  /** Absent where the page can't go that way: an automatic sort, a date view, or the list's end. */
  onMoveUp?: (() => void) | undefined;
  onMoveDown?: (() => void) | undefined;
  /** What this surface can't carry out, on top of what `pageActions` refuses. */
  withholds?: ReadonlySet<PageActionId> | undefined;
}

/**
 * A page row's right-click menu, in the phone's order: the commonest edits first, then what
 * needs a choice from a list, then Rename and Delete. `pageActions` decides what is offered.
 */
export function PageRowMenu({
  actsOn,
  folders,
  onClearDate,
  onCloseAutoFocus,
  onCompleteSelection,
  onDelete,
  onMoveDown,
  onMoveToFolder,
  onMoveUp,
  onOpenPicker,
  onPriorityChange,
  onRename,
  onSendToDay,
  onSkip,
  onStopRepeating,
  onToggleStatus,
  page,
  withholds,
}: PageRowMenuProps) {
  const { exportPage } = useExportPage();
  const { recurrenceRules } = usePages();
  const isOnePage = actsOn === 1;
  const offered = new Set(
    pageActions(page, actsOn)
      .filter((a) => a.offered)
      .map((a) => a.id)
  );
  const offers = (id: PageActionId) => offered.has(id) && !withholds?.has(id);
  const canClearDate = offers("clear-date") && onClearDate !== undefined;
  const canSkip = offers("skip") && (!isOnePage || isOpen(page));
  const hasTopRow =
    canSkip || offers("complete") || offers("send-today") || offers("send-tomorrow");
  // The picker offers Next week and No date itself, but shows one page's date, so a selection
  // keeps them as a submenu.
  const canPickDate = offers("pick-date");
  const hasSelectionWhen = !canPickDate && (offers("next-week") || canClearDate);
  // The repeat picker refuses to open on a rule it would degrade, so the menu doesn't offer it.
  const rule = recurrenceRules.find((r) => r.pageId === page.id);
  const canEditRepeat = offers("repeat") && !(rule && rruleEditWouldDegrade(rule.rrule));
  const hasStopRepeating = offers("stop-repeating") && !canEditRepeat;

  return (
    <ContextMenuContent onCloseAutoFocus={onCloseAutoFocus}>
      {offers("complete") && !isOnePage && onCompleteSelection && (
        <ContextMenuItem onSelect={onCompleteSelection}>
          <CircleCheck aria-hidden />
          Complete
        </ContextMenuItem>
      )}
      {offers("complete") && isOnePage && (
        <ContextMenuItem onSelect={onToggleStatus}>
          {isOpen(page) ? <CircleCheck aria-hidden /> : <RotateCcw aria-hidden />}
          {isOpen(page) ? "Complete" : "Reopen"}
        </ContextMenuItem>
      )}
      {canSkip && (
        <ContextMenuItem onSelect={onSkip}>
          <CircleMinus aria-hidden />
          Skip
        </ContextMenuItem>
      )}
      {offers("send-today") && (
        <ContextMenuItem onSelect={() => onSendToDay("send-today")}>
          <Sun aria-hidden />
          Today
        </ContextMenuItem>
      )}
      {offers("send-tomorrow") && (
        <ContextMenuItem onSelect={() => onSendToDay("send-tomorrow")}>
          <Sunrise aria-hidden />
          Tomorrow
        </ContextMenuItem>
      )}
      {hasTopRow && <ContextMenuSeparator />}

      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <Flag aria-hidden />
          Priority
        </ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {ALL_PRIORITIES.map((p) => (
            <ContextMenuItem
              aria-checked={isOnePage && page.priority === p}
              key={p}
              onSelect={() => onPriorityChange(p)}
              role="menuitemradio"
            >
              <MenuItemCheck checked={isOnePage && page.priority === p} />
              <span
                aria-hidden
                className={cn(
                  "w-[calc(18px*var(--ui-text-scale,1))] shrink-0 text-center text-sm font-semibold",
                  PRIORITY_COLORS[p]
                )}
              >
                {PRIORITY_CONFIG[p].icon}
              </span>
              {PRIORITY_CONFIG[p].label}
            </ContextMenuItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>

      {canPickDate && (
        <ContextMenuItem onSelect={() => onOpenPicker("pick-date")}>
          <CalendarDays aria-hidden />
          When…
        </ContextMenuItem>
      )}
      {hasSelectionWhen && (
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <CalendarDays aria-hidden />
            When
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {offers("next-week") && (
              <ContextMenuItem onSelect={() => onSendToDay("next-week")}>Next week</ContextMenuItem>
            )}
            {canClearDate && <ContextMenuItem onSelect={onClearDate}>No date</ContextMenuItem>}
          </ContextMenuSubContent>
        </ContextMenuSub>
      )}

      {offers("move-to-folder") && (
        <MoveToFolderSub
          currentFolderId={page.folderId}
          folders={folders}
          onMoveToFolder={onMoveToFolder}
        />
      )}

      {offers("tags") && (
        <ContextMenuItem onSelect={() => onOpenPicker("tags")}>
          <Hash aria-hidden />
          Tags…
        </ContextMenuItem>
      )}
      {canEditRepeat && (
        <RepeatSub
          onCustom={() => onOpenPicker("repeat")}
          onStopRepeating={onStopRepeating}
          page={page}
          rrule={rule?.rrule ?? null}
        />
      )}

      {hasStopRepeating && (
        <ContextMenuItem onSelect={onStopRepeating}>
          <Ban aria-hidden />
          Stop repeating
        </ContextMenuItem>
      )}

      {onMoveUp && (
        <ContextMenuItem onSelect={onMoveUp}>
          <ArrowUp aria-hidden />
          Move up
        </ContextMenuItem>
      )}
      {onMoveDown && (
        <ContextMenuItem onSelect={onMoveDown}>
          <ArrowDown aria-hidden />
          Move down
        </ContextMenuItem>
      )}

      <ContextMenuSeparator />

      {offers("rename") && (
        <ContextMenuItem onSelect={onRename}>
          <Pencil aria-hidden />
          Rename
        </ContextMenuItem>
      )}
      {/* Export reads the page and refuses nothing, so it has no place in the shared action
          rules; it sits above Delete to keep the destructive item last. */}
      {isOnePage && (
        <ContextMenuItem onSelect={() => void exportPage(page)}>
          <Download aria-hidden />
          Export as Markdown
        </ContextMenuItem>
      )}
      {offers("delete") && (
        <ContextMenuItem className="text-destructive focus:text-destructive" onSelect={onDelete}>
          <Trash2 aria-hidden className="text-destructive" />
          {isOnePage ? "Delete" : `Delete ${actsOn} pages`}
        </ContextMenuItem>
      )}
    </ContextMenuContent>
  );
}
