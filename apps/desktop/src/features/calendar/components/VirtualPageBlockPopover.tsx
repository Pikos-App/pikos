import type { VirtualOccurrence } from "@pikos/core";
import {
  computeScheduleTransition,
  isOpen,
  normalizeEndInput,
  PRIORITY_LABELS,
  syncedScheduleLabel,
} from "@pikos/core";
import { CalendarX, Check, Minus } from "lucide-react";

import { cn } from "@/lib/utils";
import { PageMetadataChips } from "@/shared/components/PageMetadataChips";
import { TooltipIconButton } from "@/shared/components/TooltipIconButton";
import { usePages } from "@/shared/context/PagesContext";
import { useSeriesMove } from "@/shared/context/SeriesMoveContext";
import { useUI } from "@/shared/context/UIContext";
import { useNow } from "@/shared/hooks/useNow";
import { useRecurringStatusToggle } from "@/shared/hooks/useRecurringStatusToggle";
import { useKeyboardScope } from "@/shared/keyboard/useKeyboard";

import { useRecurringActions } from "../hooks/useRecurringActions";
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
interface VirtualPageBlockPopoverProps {
  page: VirtualOccurrence;
  onClose?: () => void;
  onDelete: () => void;
}

/**
 * Metadata popover for virtual rrule occurrences. Rows follow PageBlockPopover's order but render
 * only when populated. Status appears only on a synced-origin occurrence, which completes per
 * instance; a native virtual has none, since its completions funnel to the head, though any date
 * can be skipped. Only Date is
 * editable: a virtual is an rrule expansion of the head, so editing Folder or Priority would
 * mutate every occurrence, while a new Date materialises a per-occurrence override. On a synced
 * series Date is read-only too, since the backend rejects the reschedule.
 */
export function VirtualPageBlockPopover({ onClose, onDelete, page }: VirtualPageBlockPopoverProps) {
  const { folders, recurrenceRules } = usePages();
  const { moveOccurrence } = useSeriesMove();
  const { openPage } = useUI();
  const togglePageStatus = useRecurringStatusToggle();
  const { skipBlock } = useRecurringActions(page);
  const occurrence = { originalDate: page.originalDate, pageId: page.id, ruleId: page.ruleId };

  // Close the popover so it isn't left anchored to a chip that's about to move.
  function handleDateChange(iso: string | null) {
    if (!iso) return; // clearing a virtual's date isn't meaningful — use Skip instead
    const { end, start } = computeScheduleTransition(
      { end: page.scheduledEnd, start: page.scheduledStart },
      iso
    );
    moveOccurrence({ ...occurrence, end, start });
    onClose?.();
  }

  function handleEndChange(endIso: string | null) {
    if (!page.scheduledStart) return;
    const next = normalizeEndInput(page.scheduledStart, endIso);
    moveOccurrence({ ...occurrence, end: next ?? undefined, start: page.scheduledStart });
    onClose?.();
  }

  useKeyboardScope("modal");

  const rule = recurrenceRules.find((r) => r.id === page.ruleId);
  const folder = folders.find((f) => f.id === page.folderId);
  const locked = page.scheduleLocked;
  const now = useNow();
  const lockedSchedule = locked ? syncedScheduleLabel(page, now) : null;
  const completable = !!page.syncState;

  function handleStatusToggle() {
    togglePageStatus(page, "done");
    onClose?.();
  }

  function handleSkip() {
    skipBlock();
    onClose?.();
  }

  return (
    <BlockPopoverLayout>
      <p className={cn(BLOCK_POPOVER_TITLE_CLASS, "truncate")}>{page.title || "Untitled"}</p>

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
                      isDone: !isOpen(page),
                      onChange: handleDateChange,
                      onEndChange: handleEndChange,
                      value: page.scheduledStart ?? null,
                    },
                  },
            ],
            key: "Date",
          },
          rule && {
            card: "schedule",
            chips: [
              {
                kind: "recurrence",
                props: {
                  anchorDate: rule.scheduledStart,
                  onChange: () => undefined,
                  readOnly: true,
                  rrule: rule.rrule,
                },
              },
            ],
            key: "Repeat",
          },
          completable && {
            card: "page",
            chips: [
              {
                kind: "status",
                props: { onSkip: handleSkip, onToggle: handleStatusToggle, status: page.status },
              },
            ],
            key: "Status",
          },
          folder && {
            card: "page",
            chips: [
              {
                id: "folder",
                kind: "node",
                node: <BlockFolderText folder={folder} name={folder.name} />,
              },
            ],
            key: "Folder",
          },
          page.priority > 0 && {
            card: "page",
            chips: [
              {
                id: "priority",
                kind: "node",
                node: (
                  <span className={BLOCK_ROW_TEXT_CLASS}>
                    {PRIORITY_LABELS[page.priority] ?? "None"}
                  </span>
                ),
              },
            ],
            key: "Priority",
          },
        ]}
        layout="rows"
      />

      <BlockPopoverFooter
        onOpenPage={(e) => {
          e.stopPropagation();
          openPage(page.id);
          onClose?.();
        }}
      >
        {completable && (
          <TooltipIconButton
            icon={<Check size={BLOCK_ACTION_ICON_SIZE} />}
            label="Complete this date"
            onClick={handleStatusToggle}
          />
        )}
        <TooltipIconButton
          icon={<Minus size={BLOCK_ACTION_ICON_SIZE} />}
          label="Skip this date"
          onClick={handleSkip}
        />
        <TooltipIconButton
          className={BLOCK_DELETE_CLASS}
          icon={<CalendarX size={BLOCK_ACTION_ICON_SIZE} />}
          label={occurrenceDeleteLabel(locked)}
          onClick={onDelete}
          shortcut="mod+backspace"
        />
      </BlockPopoverFooter>
    </BlockPopoverLayout>
  );
}
