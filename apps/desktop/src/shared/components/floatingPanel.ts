/**
 * The one surface everything that floats over the window draws on: dialogs, menus, popovers,
 * bars and toasts. Each takes its ground, corner, shadow and dim from here, so a new floating
 * thing starts from this rather than a recipe of its own (floatingPanel.test.ts holds that).
 *
 * The ground is the popover's, which in dark is lighter than the window, so whatever floats reads
 * as in front of it rather than as a hole. The two-layer shadow carries its own hairline ring, so
 * nothing that floats draws a border.
 */
import { cn } from "@/lib/utils";

/** The floating shadow alone, for a layer that fades it in under something lifting off the window. */
export const FLOATING_SHADOW_CLASS = cn("shadow-(--shadow-app-popover)");

const FLOATING_SURFACE_CLASS = cn(
  "border-0 bg-popover text-popover-foreground",
  FLOATING_SHADOW_CLASS
);

/** A menu, popover, bar or toast: the floating surface at an 8pt corner. */
export const FLOATING_CLASS = cn(FLOATING_SURFACE_CLASS, "rounded-lg");

/** A dialog, Quick Add or search: the floating surface at a 12pt corner. */
export const FLOATING_DIALOG_CLASS = cn(FLOATING_SURFACE_CLASS, "rounded-xl");

/** A popover whose rows sit in cards, as a calendar block's and the scheduling pickers': the
 *  grouped ground at the dialog's 12pt corner, 6pt around the cards so their 6pt corners sit
 *  concentric in it. */
export const FLOATING_GROUPED_CLASS = cn(
  FLOATING_SURFACE_CLASS,
  "rounded-xl bg-surface-popover-grouped p-[calc(6px*var(--ui-text-scale,1))]"
);

/** Behind a modal panel: the window dims a touch rather than going under a scrim. */
export const FLOATING_OVERLAY_CLASS = cn("bg-overlay-dim");

/** Opened from the keyboard many times a day, so it appears and leaves without animating. */
const NO_MOTION_CLASS = "data-[state=closed]:animate-none data-[state=open]:animate-none";

/** Quick Add's and search's panel: a dialog set high in the window, wider, and without motion. */
export const FLOATING_PANEL_CLASS = cn(
  "top-[150px] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-[calc(640px*var(--ui-text-scale,1))]",
  NO_MOTION_CLASS
);

export const FLOATING_PANEL_OVERLAY_CLASS = NO_MOTION_CLASS;

/** A menu's panel: 4pt around its items, so a 4pt item corner sits concentric in the 8pt one. */
export const MENU_PANEL_CLASS = cn(FLOATING_CLASS, "p-[4px]");

/**
 * The one menu item, for every menu, picker and list of results that floats: 13/400 in a row
 * 26pt tall, a 16pt icon slot in tertiary, and a 4pt corner. A Radix item highlights itself; a
 * listbox option highlights when `aria-selected`; anything else adds `MENU_ITEM_HIGHLIGHT_CLASS`
 * or `hover:bg-accent` itself. It never shrinks: in a flex list that scrolls, as search's, a
 * shrinking item falls to its 26pt least height and its second line overlaps the next item.
 */
export const MENU_ITEM_CLASS = cn(
  "relative flex min-h-[calc(26px*var(--ui-text-scale,1))] w-full shrink-0 cursor-default items-center gap-[calc(8px*var(--ui-text-scale,1))] rounded-sm px-[calc(8px*var(--ui-text-scale,1))] text-left text-base leading-[1.3] font-normal text-popover-foreground select-none",
  "aria-selected:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent",
  "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[16px] [&_svg:not([class*='text-'])]:text-text-tertiary"
);

/** The grey a highlighted item takes, for a row that tracks its highlight in state. */
export const MENU_ITEM_HIGHLIGHT_CLASS = cn("bg-accent");

/** An item with a second line under its title: the icon sits level with the title. */
export const MENU_ITEM_TWO_LINE_CLASS = cn(
  "items-start py-[calc(6px*var(--ui-text-scale,1))] [&>svg]:mt-px"
);

/** The second line of a two-line item. */
export const MENU_ITEM_DETAIL_CLASS = cn("mt-px block truncate text-sm text-text-tertiary");

/** A picker's least width, riding the text scale so its longest item, as "10 minutes before",
 *  never wraps. */
export const MENU_PICKER_WIDTH_CLASS = cn("min-w-[calc(220px*var(--ui-text-scale,1))]");

/** A 16pt slot for what leads an item when it isn't an icon, like a colour dot. */
export const MENU_ITEM_SLOT_CLASS = cn(
  "flex size-[calc(16px*var(--ui-text-scale,1))] shrink-0 items-center justify-center"
);

/** What an empty menu, picker or list of results says instead of items: one 13pt tertiary line,
 *  set where an item's text would start. */
export const MENU_EMPTY_CLASS = cn(
  "flex min-h-[calc(26px*var(--ui-text-scale,1))] items-center px-[calc(8px*var(--ui-text-scale,1))] text-base leading-[1.3] text-text-tertiary select-none"
);

/** A list of items that scrolls: its last visible row fades while there are more below, where a list
 *  cut on a whole row looks complete. Pair it with `markHiddenContent`. */
export const MENU_SCROLL_CLASS = cn(
  "overflow-y-auto data-[more-below]:mask-b-from-[calc(100%-32px)]"
);

/** Between groups of items: the 8% hairline, inset to the items' text. */
export const MENU_SEPARATOR_CLASS = cn("mx-[8px] my-[4px] h-px bg-border-hairline");
