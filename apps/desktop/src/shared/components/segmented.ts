import { RAISED_CLASS } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The track a toolbar's segmented control sits in: chip fill, the pressed segment raised on it. */
export const SEGMENT_TRACK_CLASS = "flex items-center rounded-lg bg-surface-chip p-0.5";

/** The track on a card already filled with the chip tint. */
export const SEGMENT_TRACK_ON_CARD_CLASS =
  "flex items-center rounded-lg bg-surface-track-on-card p-[2px]";

export function segmentClass(isPressed: boolean) {
  return cn(
    "focus-ring flex h-[calc(1.5rem*var(--ui-text-scale,1))] items-center justify-center rounded-md transition-[background-color,color]",
    isPressed
      ? cn(RAISED_CLASS, "text-text-primary")
      : "text-text-tertiary hover:text-text-secondary"
  );
}

/** A segment on a card or a grouped popover, as the scheduling pickers' quick picks, durations and
 *  Ends: 20pt, 12/500, each as wide as its label. */
export const CARD_SEGMENT_CLASS =
  "h-[calc(20px*var(--ui-text-scale,1))] flex-auto gap-[calc(4px*var(--ui-text-scale,1))] px-[calc(7px*var(--ui-text-scale,1))] text-sm font-medium whitespace-nowrap";
