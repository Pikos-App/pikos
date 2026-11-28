import type { Page } from "@pikos/core";
import { computeScheduleTransition, isDone, normalizeEndInput } from "@pikos/core";

import { DateTimePicker } from "@/shared/components/DateTimePicker";
import { usePages } from "@/shared/context/PagesContext";
import { useSeriesMove } from "@/shared/context/SeriesMoveContext";

interface DateSchedulePopoverProps {
  page: Page;
}

export function DateSchedulePopover({ page }: DateSchedulePopoverProps) {
  const { clearSchedule } = usePages();
  const { moveDates } = useSeriesMove();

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

  return (
    <DateTimePicker
      endValue={page.scheduledEnd ?? null}
      isDone={isDone(page)}
      onChange={handleDateChange}
      onEndChange={handleEndChange}
      value={page.scheduledStart ?? null}
    />
  );
}
