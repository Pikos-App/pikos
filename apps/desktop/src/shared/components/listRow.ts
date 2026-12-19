import type { ListDensity } from "@/shared/context/InterfaceSettingsContext";

/** Around each row of a list pane: 8pt in from the pane's edges and 2pt to the next row. The list
 *  draws no rule between rows; this gap and the rounded selection are what separate them. */
export const LIST_ROW_SLOT =
  "px-[calc(8px*var(--ui-text-scale,1))] pb-[calc(2px*var(--ui-text-scale,1))]";

/** A list row's own box, the one Today, the folders and Trash share: an 8pt corner and 10pt sides,
 *  with its height from `LIST_ROW_PADDING`. */
export const LIST_ROW_BOX = "rounded-lg px-[calc(10px*var(--ui-text-scale,1))]";

/** A list row's top and bottom padding at each density, riding the interface scale like its text. */
export const LIST_ROW_PADDING: Record<ListDensity, string> = {
  compact: "py-[calc(5px*var(--ui-text-scale,1))]",
  cozy: "py-[calc(10px*var(--ui-text-scale,1))]",
  spacious: "py-[calc(12px*var(--ui-text-scale,1))]",
};
