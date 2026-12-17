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

const FLOATING_SURFACE_CLASS = cn(
  "border-0 bg-popover text-popover-foreground shadow-(--shadow-app-popover)"
);

/** A menu, popover, bar or toast: the floating surface at an 8pt corner. */
export const FLOATING_CLASS = cn(FLOATING_SURFACE_CLASS, "rounded-lg");

/** A dialog, Quick Add or search: the floating surface at a 12pt corner. */
export const FLOATING_DIALOG_CLASS = cn(FLOATING_SURFACE_CLASS, "rounded-xl");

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
