import { createContext, useContext } from "react";

import { cn } from "@/lib/utils";

/**
 * On inside a page's properties row, where every picker's trigger draws as a chip. The pickers
 * are shared with Quick Add and the calendar's popovers, which keep their plain look, so the row
 * switches the look on rather than each call site passing it down through the pickers it nests.
 */
export const PropertyChipContext = createContext(false);

export function useIsPropertyChip(): boolean {
  return useContext(PropertyChipContext);
}

/**
 * A set property shows its value on the chip fill. An unset one is only its icon in tertiary,
 * taking the fill on hover and focus so it still reads as something to press.
 */
export function propertyChipClass(isSet: boolean): string {
  return cn(
    "inline-flex h-[calc(26px*var(--ui-text-scale,1))] min-w-0 shrink-0 items-center gap-ui-xs rounded-[6px] px-[calc(8px*var(--ui-text-scale,1))] text-sm font-normal whitespace-nowrap tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
    isSet
      ? "bg-surface-chip text-muted-foreground hover:text-foreground"
      : "text-subtle hover:bg-surface-chip hover:text-muted-foreground focus-visible:bg-surface-chip"
  );
}
