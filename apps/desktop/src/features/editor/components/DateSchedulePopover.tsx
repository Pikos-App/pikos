import type { Page } from "@pikos/core";
import { isOpen } from "@pikos/core";

import { DateTimePicker } from "@/shared/components/DateTimePicker";
import { usePageDateChange } from "@/shared/hooks/usePageDateChange";

interface DateSchedulePopoverProps {
  page: Page;
}

export function DateSchedulePopover({ page }: DateSchedulePopoverProps) {
  const { onChange, onEndChange } = usePageDateChange(page);

  return (
    <DateTimePicker
      endValue={page.scheduledEnd ?? null}
      isDone={!isOpen(page)}
      onChange={onChange}
      onEndChange={onEndChange}
      value={page.scheduledStart ?? null}
    />
  );
}
