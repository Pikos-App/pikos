import { createContext, type RefObject, useContext } from "react";

import { cn } from "@/lib/utils";
import { type BesideSide, useBesideSide } from "@/shared/hooks/useBesideSide";

/**
 * Set inside a popover's labelled rows, as a calendar block's, where each picker's trigger draws
 * as its row's value. It holds the row, so a picker that opens beside the popover anchors to the
 * row's full width rather than to its own trigger at the popover's edge, and so never opens over
 * the popover it came from.
 */
export const PopoverRowContext = createContext<RefObject<HTMLElement | null> | null>(null);

export function usePopoverRow(): RefObject<HTMLElement | null> | null {
  return useContext(PopoverRowContext);
}

/** How far beside its row a picker opens: 8pt off the popover's edge, past the 6pt the grouped
 *  popover pads its cards with. */
function besideRowGap(): number {
  const rootStyle = getComputedStyle(document.documentElement);
  const scale = parseFloat(rootStyle.getPropertyValue("--ui-text-scale")) || 1;
  return 8 + 6 * scale;
}

/**
 * Where a picker's content opens. In a popover's row, which the caller renders as a
 * `PopoverAnchor`, it opens beside that popover; elsewhere on `side` of its own trigger.
 * `measureContent` is the picker content's ref, which measures it to choose a side.
 */
export function useRowPlacement(side: "bottom" | "right" = "bottom"): {
  measureContent: (content: HTMLElement | null) => void;
  side: BesideSide;
  sideOffset: number;
} {
  const row = usePopoverRow();
  const gap = row ? besideRowGap() : 0;
  const [rowSide, measureContent] = useBesideSide(() => row?.current, gap);
  if (!row) return { measureContent, side, sideOffset: 4 };

  return { measureContent, side: rowSide, sideOffset: rowSide === "bottom" ? 4 : gap };
}

/** A row's value: secondary text that takes a fill on hover, as a pop-up button in System
 *  Settings does. An unset value is tertiary. */
export function rowValueClass(isSet: boolean): string {
  return cn(
    "-mr-[calc(4px*var(--ui-text-scale,1))] inline-flex max-w-full min-w-0 items-center gap-[calc(6px*var(--ui-text-scale,1))] rounded-sm px-[calc(4px*var(--ui-text-scale,1))] py-[calc(3px*var(--ui-text-scale,1))] text-base whitespace-nowrap tabular-nums focus-ring transition-colors hover:bg-surface-popover-hover hover:text-foreground",
    isSet ? "text-text-secondary" : "text-text-tertiary"
  );
}
