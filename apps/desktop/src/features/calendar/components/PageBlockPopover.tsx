import type { PagePriority, PageSummary } from "@pikos/core";
import {
  getLocalTimezone,
  isOpen,
  isTimedIso,
  rruleToLabel,
  snapAnchorToRule,
  syncedScheduleLabel,
  toggledStatus,
} from "@pikos/core";
import { CalendarOff, CalendarX, Check, Minus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "@/lib/utils";
import { PageMetadataChips } from "@/shared/components/PageMetadataChips";
import { SyncedEventDetails } from "@/shared/components/SyncedEventDetails";
import { SyncedLockHint } from "@/shared/components/SyncedLockHint";
import { TooltipIconButton } from "@/shared/components/TooltipIconButton";
import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import { useNow } from "@/shared/hooks/useNow";
import { usePageDateChange } from "@/shared/hooks/usePageDateChange";
import { useRecurringStatusToggle } from "@/shared/hooks/useRecurringStatusToggle";
import { useKeyboardScope } from "@/shared/keyboard/useKeyboard";

import { useRecurringActions } from "../hooks/useRecurringActions";
import { blockTitleEdit } from "../utils/blockTitleEdit";
import { occurrenceDeleteLabel } from "../utils/occurrenceDeleteLabel";
import {
  BLOCK_ACTION_ICON_SIZE,
  BLOCK_DELETE_CLASS,
  BLOCK_POPOVER_TITLE_CLASS,
  BLOCK_ROW_TEXT_CLASS,
  BlockFolderText,
  BlockPopoverFooter,
  BlockPopoverLayout,
} from "./BlockPopoverParts";
interface PageBlockPopoverProps {
  page: PageSummary;
  onClose?: () => void;
  onDelete?: () => void;
  onRemoveDate?: () => void;
}

/** Opens on single click without setting activePageId, so calendar context is preserved. */
export function PageBlockPopover({ onClose, onDelete, onRemoveDate, page }: PageBlockPopoverProps) {
  const {
    createRecurrence,
    deleteRecurrence,
    folders,
    recurrenceRules,
    scheduleOnce,
    updatePage,
    updateRecurrence,
  } = usePages();
  const { onChange: handleDateChange, onEndChange: handleEndChange } = usePageDateChange(page);
  const togglePageStatus = useRecurringStatusToggle();
  const { skipBlock } = useRecurringActions(page);
  const { openPage } = useUI();

  useKeyboardScope("modal");

  const [titleValue, setTitleValue] = useState(page.title);
  const [openingTitle] = useState(page.title);
  // Enter commits and closes, and the blur that follows reads either the typed text
  // or the title it became; neither may commit again and create a second repeat.
  const committedTitle = useRef<{ title: string; typed: string } | null>(null);

  // Sync every keystroke to the store (debounced) so close paths that skip our blur handler (outside
  // click, Escape, parent unmount) still see the latest title when checking whether it's untitled.
  function handleTitleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = e.target.value;
    setTitleValue(next);
    if (next !== page.title) {
      updatePage(page.id, { title: next });
    }
  }

  const isClosed = !isOpen(page);

  function handleStatusToggle() {
    togglePageStatus(page, toggledStatus(page));
  }

  function commitTitle(typed: string, emptyTitle: string) {
    const last = committedTitle.current;
    const isCommitted = typed === last?.typed || typed === last?.title;
    if (isCommitted) return;

    const isRenamed = typed !== "" && typed !== openingTitle;
    if (!isRenamed) {
      const title = typed || emptyTitle;
      if (title !== page.title) updatePage(page.id, { title });
      return;
    }

    const { patch, rrule } = blockTitleEdit(typed, openingTitle || emptyTitle, page, folders);
    const title = patch.title ?? typed;
    committedTitle.current = { title, typed };
    setTitleValue(title);
    updatePage(page.id, patch);
    if (rrule) void handleRecurrenceChange(rrule);
  }

  function handleTitleBlur(e: React.FocusEvent<HTMLInputElement>) {
    commitTitle(e.currentTarget.value.trim(), page.title);
  }

  function handleTitleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      commitTitle(e.currentTarget.value.trim(), "Untitled");
      onClose?.();
    }
  }

  function handlePriorityChange(priority: PagePriority) {
    updatePage(page.id, { priority });
  }

  function handleFolderChange(folderId: string | null) {
    updatePage(page.id, { folderId });
  }

  async function handleRecurrenceChange(rrule: string | null) {
    const existing = recurrenceRules.find((r) => r.pageId === page.id);
    if (!rrule) {
      if (existing) await deleteRecurrence(existing.id);
      return;
    }
    if (existing) {
      await updateRecurrence(existing.id, { rrule });
      // Snap the head onto the first date the (possibly re-dayed) rule permits
      // so no stray "first run" lingers on an excluded weekday.
      const snapped = snapAnchorToRule(rrule, existing.scheduledStart);
      if (snapped !== existing.scheduledStart) {
        await scheduleOnce(page.id, snapped, page.scheduledEnd ?? undefined);
      }
      return;
    }
    if (!page.scheduledStart) return;
    // Snap the anchor onto the first permitted occurrence (e.g. a Sunday date
    // under an M/W/F rule moves to Monday) before anchoring the rule there.
    const anchorStart = snapAnchorToRule(rrule, page.scheduledStart);
    if (anchorStart !== page.scheduledStart) {
      await scheduleOnce(page.id, anchorStart, page.scheduledEnd ?? undefined);
    }
    const tz = getLocalTimezone();
    await createRecurrence({
      pageId: page.id,
      rrule,
      scheduledStart: anchorStart,
      ...(page.scheduledEnd ? { scheduledEnd: page.scheduledEnd } : {}),
      timezone: tz,
    });
  }

  const recurrenceRule = recurrenceRules.find((r) => r.pageId === page.id);

  // Synced events own a locked mirror: title, folder, date and recurrence are read-only (the backend
  // would reject an edit); body, priority and reminders stay open.
  const locked = page.scheduleLocked;
  const detached = page.syncState === "detached";
  const now = useNow();
  const lockedSchedule = locked ? syncedScheduleLabel(page, now) : null;
  const folder = folders.find((f) => f.id === page.folderId);
  const calendarName = folder?.name ?? "Calendar";
  // A moved occurrence is shaped from its series page, but deleting it dismisses one date.
  const isOccurrence = "originalDate" in page;
  // A one-off page completes from its Status row, which is named Complete; a repeating page's
  // date says it completes this date alone, as the phone's menu does.
  const completesThisOne = !isClosed && (isOccurrence || !!recurrenceRule);

  function handleOpenPage(e: React.MouseEvent) {
    e.stopPropagation();
    openPage(page.id);
    onClose?.();
  }

  return (
    <BlockPopoverLayout>
      {/* No banner for an active mirror: the block colour, Folder row and read-only fields convey it.
          Detachment is a real warning state, so it keeps its notice. */}
      {detached && (
        <div className="flex items-center gap-1.5 px-[calc(8px*var(--ui-text-scale,1))] pt-[calc(4px*var(--ui-text-scale,1))] text-sm text-text-tertiary">
          <CalendarOff size={12} />
          <span className="truncate">
            {page.detachIsReversible
              ? `The ${calendarName} calendar is turned off`
              : `Removed from the ${calendarName} calendar`}
          </span>
        </div>
      )}
      {locked ? (
        // Text, not a read-only input: the popover's focus trap lands on the first focusable thing, and an
        // input that takes focus and selects its contents reads as a title about to be typed over, on the
        // one page whose title can't be.
        <div className="flex items-center gap-2 pr-[calc(6px*var(--ui-text-scale,1))]">
          <span className={cn(BLOCK_POPOVER_TITLE_CLASS, "min-w-0 flex-1 truncate")}>
            {titleValue || <span className="text-text-tertiary">Untitled</span>}
          </span>
          <SyncedLockHint />
        </div>
      ) : (
        <input
          autoFocus
          className={BLOCK_POPOVER_TITLE_CLASS}
          onBlur={handleTitleBlur}
          onChange={handleTitleChange}
          onFocus={(e) => {
            const el = e.currentTarget;
            requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
          }}
          onKeyDown={handleTitleKeyDown}
          placeholder="Untitled"
          value={titleValue}
        />
      )}

      <PageMetadataChips
        groups={[
          (!locked || !!lockedSchedule) && {
            card: "schedule",
            chips: [
              locked
                ? {
                    id: "schedule",
                    kind: "node",
                    node: <span className={BLOCK_ROW_TEXT_CLASS}>{lockedSchedule}</span>,
                  }
                : {
                    kind: "date",
                    props: {
                      endValue: page.scheduledEnd ?? null,
                      isDone: isClosed,
                      onChange: handleDateChange,
                      onEndChange: handleEndChange,
                      value: page.scheduledStart ?? null,
                    },
                  },
            ],
            key: "Date",
          },
          // A timed page reminds on a lead time; an all-day page offers the day-before anchor.
          !!page.scheduledStart && {
            card: "schedule",
            chips: [
              {
                kind: "reminder",
                props: { allDay: !isTimedIso(page.scheduledStart), pageId: page.id },
              },
            ],
            key: "Reminder",
          },
          {
            card: "schedule",
            chips: [
              locked
                ? {
                    id: "recurrence",
                    kind: "node",
                    node: (
                      <span className={BLOCK_ROW_TEXT_CLASS}>
                        {recurrenceRule ? rruleToLabel(recurrenceRule.rrule) : "Does not repeat"}
                      </span>
                    ),
                  }
                : {
                    kind: "recurrence",
                    props: {
                      anchorDate: page.scheduledStart ?? null,
                      onChange: (rrule) => void handleRecurrenceChange(rrule),
                      rrule: recurrenceRule?.rrule ?? null,
                    },
                  },
            ],
            key: "Repeat",
          },
          {
            card: "page",
            chips: [
              {
                kind: "status",
                props: { onSkip: skipBlock, onToggle: handleStatusToggle, status: page.status },
              },
            ],
            key: "Status",
          },
          {
            card: "page",
            chips: [
              locked
                ? {
                    id: "calendar",
                    kind: "node",
                    node: <BlockFolderText folder={folder} name={calendarName} />,
                  }
                : {
                    kind: "folder",
                    props: { folders, onChange: handleFolderChange, value: page.folderId },
                  },
            ],
            key: "Folder",
          },
          {
            card: "page",
            chips: [
              {
                kind: "priority",
                props: { onSelect: handlePriorityChange, priority: page.priority },
              },
            ],
            key: "Priority",
          },
        ]}
        layout="rows"
      />

      {locked && (
        <SyncedEventDetails
          attendees={page.mirrorAttendees}
          className="px-[calc(8px*var(--ui-text-scale,1))]"
          location={page.mirrorLocation}
        />
      )}

      <BlockPopoverFooter onOpenPage={handleOpenPage}>
        {onRemoveDate && page.scheduledStart && !locked && (
          <TooltipIconButton
            icon={<CalendarX size={BLOCK_ACTION_ICON_SIZE} />}
            label="No date"
            onClick={() => {
              handleDateChange(null);
              onRemoveDate();
            }}
          />
        )}
        {completesThisOne && (
          <TooltipIconButton
            icon={<Check size={BLOCK_ACTION_ICON_SIZE} />}
            label="Complete this date"
            onClick={handleStatusToggle}
          />
        )}
        {completesThisOne && (
          <TooltipIconButton
            icon={<Minus size={BLOCK_ACTION_ICON_SIZE} />}
            label="Skip this date"
            onClick={skipBlock}
          />
        )}
        {onDelete && (
          <TooltipIconButton
            className={BLOCK_DELETE_CLASS}
            icon={
              isOccurrence ? (
                <CalendarX size={BLOCK_ACTION_ICON_SIZE} />
              ) : (
                <Trash2 size={BLOCK_ACTION_ICON_SIZE} />
              )
            }
            label={isOccurrence ? occurrenceDeleteLabel(locked) : "Delete"}
            onClick={onDelete}
            shortcut="mod+backspace"
          />
        )}
      </BlockPopoverFooter>
    </BlockPopoverLayout>
  );
}
