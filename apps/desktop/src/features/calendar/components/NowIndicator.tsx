import { mapDateToY } from "@pikos/core";

import { useCalendarSettings } from "@/shared/context/CalendarSettingsContext";

/**
 * Today's column. The line paints under the page blocks that follow it, so it never strikes
 * through a block's title or time; only the dot rises above them, which keeps the current time
 * findable when a block covers the whole line.
 */
export function NowIndicator({ now }: { now: Date }) {
  const { geometry } = useCalendarSettings();
  const top = mapDateToY(now, geometry);

  return (
    <div
      aria-label="Current time"
      className="pointer-events-none absolute inset-x-0"
      role="separator"
      style={{ top }}
    >
      <div
        className="absolute -top-[3px] -left-[4px] z-20 size-[8px] rounded-full bg-primary"
        data-now-dot
      />
      <div className="h-[2px] bg-primary" data-now-line="today" />
    </div>
  );
}

/** The current time across the span's other days, faint so today's line reads as the one. */
export function NowSpanLine({ now }: { now: Date }) {
  const { geometry } = useCalendarSettings();
  const top = mapDateToY(now, geometry);

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 h-px bg-primary/25"
      data-now-line="span"
      style={{ top }}
    />
  );
}
