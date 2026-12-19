import { formatClockTime } from "@pikos/core";
import { format } from "date-fns";

/** What a drag's tag says it will land on: "Wed 3:15pm", in the clock the device uses. */
export function dropWhenLabel(start: Date): string {
  return `${format(start, "EEE")} ${formatClockTime(start.getHours(), start.getMinutes())}`;
}

/** What an all-day drop's tag says: "Wed, all day". */
export function allDayDropWhenLabel(day: Date): string {
  return `${format(day, "EEE")}, all day`;
}

/** A ghost closer to the grid's top than this carries its tag under it, where the grid can't clip
 *  it. */
export const DROP_WHEN_FLIP_PX = 24;

/** The tag above a drag's ghost: above it so the pointer, holding the block, doesn't cover it. */
export const DROP_WHEN_CLASS =
  "pointer-events-none absolute bottom-full left-0 z-10 mb-1 rounded-sm bg-surface-popover px-1.5 py-0.5 type-ui-sm font-medium whitespace-nowrap text-foreground tabular-nums shadow-[0_0_0_0.5px_var(--border-hairline-strong),var(--shadow-app-sm)] data-[below]:top-full data-[below]:bottom-auto data-[below]:mt-1 data-[below]:mb-0";
