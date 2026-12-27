import type { PageSummary } from "@pikos/core";
import { isOpen } from "@pikos/core";

import { DateTimePicker } from "@/shared/components/DateTimePicker";
import type { AnchoredOpen } from "@/shared/components/PickerTrigger";
import { usePageDateChange } from "@/shared/hooks/usePageDateChange";

/** The byline's date picker, opened beside a list row or search result from its menu. */
export function RowDatePicker({ anchored, page }: { anchored: AnchoredOpen; page: PageSummary }) {
  const { onChange, onEndChange } = usePageDateChange(page);

  return (
    <DateTimePicker
      anchored={anchored}
      endValue={page.scheduledEnd ?? null}
      isDone={!isOpen(page)}
      onChange={onChange}
      onEndChange={onEndChange}
      value={page.scheduledStart ?? null}
    />
  );
}
