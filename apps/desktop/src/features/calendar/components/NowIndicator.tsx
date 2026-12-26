import { mapDateToY } from "@pikos/core";

import { useCalendarSettings } from "@/shared/context/CalendarSettingsContext";

/**
 * Today's column only; the week's other days draw no line. The line paints under the page blocks that follow it, so it never strikes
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
      {/* It ends where a block does, so a covered line shows nothing in the gap beside the block. */}
      <div className="mr-[2px] h-[2px] bg-primary" data-now-line="today" />
    </div>
  );
}
