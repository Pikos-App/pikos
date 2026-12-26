export type ListDensity = "compact" | "cozy" | "spacious";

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

/** How tall a row with no subtitle draws at 100% text, the gap below it included. The list lays out
 *  rows it hasn't drawn by this, so a wrong height moves the rows under a jump and redraws the list. */
const LIST_ROW_HEIGHT: Record<ListDensity, number> = { compact: 26, cozy: 36, spacious: 40 };
const SUBTITLE_HEIGHT = 18;

/** A page row's height before it's drawn. Compact shows no subtitle. */
export function listRowHeight(
  density: ListDensity,
  textScale: number,
  subtitle?: string | null
): number {
  const showsSubtitle = density !== "compact" && Boolean(subtitle);

  return (LIST_ROW_HEIGHT[density] + (showsSubtitle ? SUBTITLE_HEIGHT : 0)) * textScale;
}
