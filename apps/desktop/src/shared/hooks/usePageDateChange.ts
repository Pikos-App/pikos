import type { PageSummary } from "@pikos/core";
import { computeScheduleTransition, normalizeEndInput } from "@pikos/core";

import { useSeriesMove } from "@/shared/context/SeriesMoveContext";
import { usePageRowActions } from "@/shared/hooks/usePageRowActions";
import { captureListMotion } from "@/shared/motion/listMotion";

/** A date picker's writes for one page. A new start keeps the length, and No date clears the
 *  date as the row menu does, with Undo. */
export function usePageDateChange(page: PageSummary) {
  const { clearDates } = usePageRowActions();
  const { moveDates } = useSeriesMove();

  function onChange(iso: string | null) {
    if (!iso) {
      clearDates([page]);
      return;
    }

    captureListMotion();
    const { end, start } = computeScheduleTransition(
      { end: page.scheduledEnd, start: page.scheduledStart },
      iso
    );
    moveDates([{ end, pageId: page.id, start }]);
  }

  function onEndChange(endIso: string | null) {
    if (!page.scheduledStart) return;

    captureListMotion();
    const end = normalizeEndInput(page.scheduledStart, endIso);
    moveDates([{ end, pageId: page.id, start: page.scheduledStart }]);
  }

  return { onChange, onEndChange };
}
