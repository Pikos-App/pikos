import type { Folder, Page, PagePriority, PageStatus } from "@pikos/core";
import { isTimedIso, rruleToLabel, syncedScheduleLabel, toggledStatus } from "@pikos/core";
import { Calendar, CalendarDays, CalendarSync, Repeat2 } from "lucide-react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { KeyboardShortcut } from "@/shared/components/KeyboardShortcut";
import { type MetadataChip, PageMetadataChips } from "@/shared/components/PageMetadataChips";
import { propertyChipClass } from "@/shared/components/propertyChip";
import { usePages } from "@/shared/context/PagesContext";
import { useNow } from "@/shared/hooks/useNow";

import { useBacklinks } from "../hooks/useBacklinks";
import { BacklinksButton } from "./BacklinksButton";
import { DateSchedulePopover } from "./DateSchedulePopover";

interface BylineProps {
  page: Page;
  folders: Folder[];
  allTags: string[];
  onStatusChange: (status: PageStatus) => void;
  onFolderChange: (folderId: string | null) => void;
  onPriorityChange: (priority: PagePriority) => void;
  onTagToggle: (name: string) => void;
  onRecurrenceChange: (rrule: string | null) => void;
  onOpenInCalendar?: () => void;
}

export function Byline({
  allTags,
  folders,
  onFolderChange,
  onOpenInCalendar,
  onPriorityChange,
  onRecurrenceChange,
  onStatusChange,
  onTagToggle,
  page,
}: BylineProps) {
  const { recurrenceRules } = usePages();
  const recurrenceRule = recurrenceRules.find((r) => r.pageId === page.id);
  const backlinks = useBacklinks(page.id);
  const hasBacklinks = backlinks.length > 0;

  // Synced events lock title, folder, schedule and recurrence to the mirror; the rest stays editable.
  const locked = page.scheduleLocked;
  const calendarName = folders.find((f) => f.id === page.folderId)?.name ?? "Calendar";
  const now = useNow();
  const lockedSchedule = locked ? syncedScheduleLabel(page, now) : null;
  const lockedRecurrenceLabel =
    locked && recurrenceRule ? rruleToLabel(recurrenceRule.rrule) : null;

  const folderChip: MetadataChip = locked
    ? {
        id: "calendar",
        kind: "node",
        node: (
          <span className={cn(propertyChipClass(true), "cursor-default")}>
            <CalendarSync aria-hidden="true" className="shrink-0" size={13} />
            <span className="max-w-[calc(140px*var(--ui-text-scale,1))] truncate">
              {calendarName}
            </span>
          </span>
        ),
      }
    : { kind: "folder", props: { folders, onChange: onFolderChange, value: page.folderId } };

  const scheduleChip: MetadataChip | null = locked
    ? lockedSchedule
      ? {
          id: "schedule",
          kind: "node",
          node: (
            <span
              aria-label={`Scheduled: ${lockedSchedule}`}
              className={cn(propertyChipClass(true), "cursor-default")}
            >
              <Calendar aria-hidden="true" className="shrink-0" size={13} />
              {lockedSchedule}
            </span>
          ),
        }
      : null
    : { id: "schedule", kind: "node", node: <DateSchedulePopover page={page} /> };

  const recurrenceChip: MetadataChip | null = locked
    ? lockedRecurrenceLabel
      ? {
          id: "recurrence",
          kind: "node",
          node: (
            <span className={cn(propertyChipClass(true), "cursor-default")}>
              <Repeat2 aria-hidden="true" className="shrink-0" size={13} />
              <span className="truncate">{lockedRecurrenceLabel}</span>
            </span>
          ),
        }
      : null
    : {
        kind: "recurrence",
        props: {
          anchorDate: page.scheduledStart ?? null,
          onChange: onRecurrenceChange,
          rrule: recurrenceRule?.rrule ?? null,
          variant: "icon",
        },
      };

  return (
    // Wraps rather than clips, so a large interface size can't push the folder off first. Source
    // order is the ranking: status, folder and date hold the first line, tags move down.
    <div
      aria-label="Page properties"
      className="flex flex-wrap items-center gap-ui-xs pt-2 pb-4"
      role="group"
    >
      <PageMetadataChips
        groups={[
          {
            chips: [
              {
                kind: "status",
                props: {
                  onSkip: () => onStatusChange("skipped"),
                  onToggle: () => onStatusChange(toggledStatus(page)),
                  status: page.status,
                },
              },
            ],
            key: "status",
          },
          { chips: [folderChip], key: "folder" },
          {
            boxed: true,
            chips: [
              scheduleChip,
              // A timed page reminds on a lead time; an all-day page has no start to count back
              // from, so it offers the day-before anchor. Reminders stay editable on every synced
              // event because occurrences fire per-occurrence.
              !!page.scheduledStart && {
                kind: "reminder",
                props: { allDay: !isTimedIso(page.scheduledStart), pageId: page.id },
              },
              recurrenceChip,
              onOpenInCalendar && {
                id: "open-in-calendar",
                kind: "node",
                node: (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        aria-label="Show in calendar"
                        className={propertyChipClass(false)}
                        onClick={onOpenInCalendar}
                      >
                        <CalendarDays size={13} />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      <span className="inline-flex items-center gap-1.5">
                        Show in calendar <KeyboardShortcut shortcut="mod+shift+c" />
                      </span>
                    </TooltipContent>
                  </Tooltip>
                ),
              },
            ],
            key: "schedule",
          },
          {
            chips: [
              {
                kind: "priority",
                props: { onSelect: onPriorityChange, priority: page.priority, variant: "byline" },
              },
            ],
            key: "priority",
          },
          {
            chips: [
              { kind: "tags", props: { allTags, onToggle: onTagToggle, selected: page.tags } },
            ],
            key: "tags",
          },
          hasBacklinks && {
            chips: [
              {
                id: "backlinks",
                kind: "node",
                node: <BacklinksButton backlinks={backlinks} />,
              },
            ],
            key: "backlinks",
          },
        ]}
        layout="chips"
      />
    </div>
  );
}
