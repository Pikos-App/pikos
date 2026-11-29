import { cn } from "@/lib/utils";

/** The track a toolbar's segmented control sits in: chip fill, the pressed segment raised on it. */
export const SEGMENT_TRACK_CLASS = "flex items-center rounded-[7px] bg-surface-chip p-0.5";

export function segmentClass(isPressed: boolean) {
  return cn(
    "flex h-[calc(1.5rem*var(--ui-text-scale,1))] items-center justify-center rounded-[5px] transition-[background-color,color] duration-[var(--transition-fast)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
    isPressed
      ? "bg-surface-popover text-text-primary shadow-[var(--shadow-app-sm)]"
      : "text-text-tertiary hover:text-text-secondary"
  );
}
