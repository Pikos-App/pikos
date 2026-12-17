import { RAISED_CLASS } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The track a toolbar's segmented control sits in: chip fill, the pressed segment raised on it. */
export const SEGMENT_TRACK_CLASS = "flex items-center rounded-lg bg-surface-chip p-0.5";

/** The track on a card already filled with the chip tint: a step darker than the card. */
export const SEGMENT_TRACK_ON_CARD_CLASS =
  "flex items-center rounded-lg bg-[rgba(22,22,19,0.06)] p-[2px] dark:bg-[rgba(0,0,0,0.22)]";

export function segmentClass(isPressed: boolean) {
  return cn(
    "focus-ring flex h-[calc(1.5rem*var(--ui-text-scale,1))] items-center justify-center rounded-md transition-[background-color,color] duration-[var(--transition-fast)]",
    isPressed
      ? cn(RAISED_CLASS, "text-text-primary")
      : "text-text-tertiary hover:text-text-secondary"
  );
}
