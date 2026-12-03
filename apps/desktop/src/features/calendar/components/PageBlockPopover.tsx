import type { PagePriority, PageSummary } from "@pikos/core";
import {
  computeScheduleTransition,
  getLocalTimezone,
  isDone,
  isTimedIso,
  normalizeEndInput,
  rruleToLabel,
  snapAnchorToRule,
  syncedScheduleLabel,
} from "@pikos/core";
import { CalendarOff, CalendarX, Check, ExternalLink, Trash2 } from "lucide-react";
import { useRef, useState } from "react";

import { PageMetadataChips } from "@/shared/components/PageMetadataChips";
import { SyncedEventDetails } from "@/shared/components/SyncedEventDetails";
import { SyncedLockHint } from "@/shared/components/SyncedLockHint";
import { TooltipIconButton } from "@/shared/components/TooltipIconButton";
import { usePages } from "@/shared/context/PagesContext";
import { useSeriesMove } from "@/shared/context/SeriesMoveContext";
import { useUI } from "@/shared/context/UIContext";
import { useRecurringStatusToggle } from "@/shared/hooks/useRecurringStatusToggle";
import { useKeyboardScope } from "@/shared/keyboard/useKeyboard";

import { blockTitleEdit } from "../utils/blockTitleEdit";
import { occurrenceDeleteLabel } from "../utils/occurrenceDeleteLabel";
interface PageBlockPopoverProps {
  page: PageSummary;
  onClose?: () => void;
  onDelete?: () => void;
  onRemoveDate?: () => void;
}

/** Opens on single click without setting activePageId, so calendar context is preserved. */
export function PageBlockPopover({ onClose, onDelete, onRemoveDate, page }: PageBlockPopoverProps) {
  const {
    clearSchedule,
    createRecurrence,
    deleteRecurrence,
    folders,
    recurrenceRules,
    scheduleOnce,
    updatePage,
    updateRecurrence,
  } = usePages();
  const { moveDates } = useSeriesMove();
  const togglePageStatus = useRecurringStatusToggle();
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

  const done = isDone(page);

  function handleStatusToggle() {
    togglePageStatus(page, done ? "not_started" : "done");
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

  function handleDateChange(iso: string | null) {
    if (!iso) {
      void clearSchedule(page.id);
      return;
    }
    const { end, start } = computeScheduleTransition(
      { end: page.scheduledEnd, start: page.scheduledStart },
      iso
    );
    moveDates([{ end, pageId: page.id, start }]);
  }

  function handleEndChange(endIso: string | null) {
    if (!page.scheduledStart) return;
    const next = normalizeEndInput(page.scheduledStart, endIso);
    moveDates([{ end: next, pageId: page.id, start: page.scheduledStart }]);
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
  const lockedSchedule = locked ? syncedScheduleLabel(page) : null;
  const calendarName = folders.find((f) => f.id === page.folderId)?.name ?? "Calendar";
  // A moved occurrence is shaped from its series page, but deleting it dismisses one date.
  const isOccurrence = "originalDate" in page;
  // A one-off page completes from its Status row, which is named Complete; a repeating page's
  // date says it completes this date alone, as the phone's menu does.
  const completesThisOne = !done && (isOccurrence || !!recurrenceRule);

  function handleOpenPage(e: React.MouseEvent) {
    e.stopPropagation();
    openPage(page.id);
    onClose?.();
  }

  return (
    <div className="flex flex-col gap-3">
      {/* No banner for an active mirror: the block colour, Folder row and read-only fields convey it.
          Detachment is a real warning state, so it keeps its notice. */}
      {detached && (
        <div className="flex items-center gap-1.5 text-xs text-subtle">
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
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
            {titleValue || <span className="text-subtle">Untitled</span>}
          </span>
          <SyncedLockHint />
        </div>
      ) : (
        <input
          autoFocus
          className="w-full border-0 bg-transparent text-sm font-medium text-foreground outline-none placeholder:text-subtle"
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

      <div className="flex flex-col gap-2">
        <PageMetadataChips
          groups={[
            {
              chips: [{ kind: "status", props: { checked: done, onToggle: handleStatusToggle } }],
              key: "Status",
            },
            {
              chips: [
                locked
                  ? {
                      id: "calendar",
                      kind: "node",
                      node: (
                        <span className="cursor-default truncate text-sm text-muted-foreground">
                          {calendarName}
                        </span>
                      ),
                    }
                  : {
                      kind: "folder",
                      props: { folders, onChange: handleFolderChange, value: page.folderId },
                    },
              ],
              key: "Folder",
            },
            {
              boxed: true,
              chips: [
                locked
                  ? lockedSchedule
                    ? {
                        id: "schedule",
                        kind: "node",
                        node: (
                          <span className="cursor-default text-sm text-muted-foreground">
                            {lockedSchedule}
                          </span>
                        ),
                      }
                    : null
                  : {
                      kind: "date",
                      props: {
                        endValue: page.scheduledEnd ?? null,
                        isDone: done,
                        onChange: handleDateChange,
                        onEndChange: handleEndChange,
                        value: page.scheduledStart ?? null,
                      },
                    },
                // A timed page reminds on a lead time; an all-day page offers the day-before anchor.
                !!page.scheduledStart && {
                  kind: "reminder",
                  props: {
                    allDay: !isTimedIso(page.scheduledStart),
                    iconSize: 12,
                    pageId: page.id,
                  },
                },
              ],
              key: "Date",
            },
            {
              chips: [
                locked
                  ? {
                      id: "recurrence",
                      kind: "node",
                      node: (
                        <span className="cursor-default truncate text-sm text-muted-foreground">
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
              key: "Repeats",
            },
            {
              chips: [
                {
                  kind: "priority",
                  props: {
                    onSelect: handlePriorityChange,
                    priority: page.priority,
                    variant: "byline",
                  },
                },
              ],
              key: "Priority",
            },
          ]}
          layout="rows"
        />

        {locked && (
          <SyncedEventDetails attendees={page.mirrorAttendees} location={page.mirrorLocation} />
        )}
      </div>

      <div className="flex items-center justify-between border-t border-border/40 pt-1">
        <button
          className="inline-flex items-center gap-1.5 text-xs text-subtle transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          onClick={handleOpenPage}
        >
          <ExternalLink size={11} />
          Open page
        </button>
        <div className="flex items-center gap-2">
          {onRemoveDate && page.scheduledStart && !locked && (
            <TooltipIconButton
              className="inline-flex items-center gap-1 text-xs text-subtle transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              icon={<CalendarX size={11} />}
              label="No date"
              onClick={() => {
                void clearSchedule(page.id);
                onRemoveDate();
              }}
            />
          )}
          {completesThisOne && (
            <button
              className="inline-flex items-center gap-1 text-xs text-subtle transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              onClick={handleStatusToggle}
              type="button"
            >
              <Check size={11} />
              Complete this one
            </button>
          )}
          {onDelete && (
            <button
              className="inline-flex items-center gap-1 text-xs text-subtle transition-colors hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              onClick={onDelete}
              type="button"
            >
              {isOccurrence ? <CalendarX size={11} /> : <Trash2 size={11} />}
              {isOccurrence ? occurrenceDeleteLabel(locked) : "Delete"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
