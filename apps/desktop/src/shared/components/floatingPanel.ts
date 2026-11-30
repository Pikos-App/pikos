/** Opened from the keyboard many times a day, so it appears and leaves without animating. */
const NO_MOTION_CLASS = "data-[state=closed]:animate-none data-[state=open]:animate-none";

/** Quick Add's and search's panel: it floats over a barely dimmed window rather than a scrim. */
export const FLOATING_PANEL_CLASS = `top-[150px] translate-y-0 gap-0 overflow-hidden rounded-xl border-0 bg-popover p-0 shadow-[var(--shadow-app-popover)] sm:max-w-[calc(640px*var(--ui-text-scale,1))] ${NO_MOTION_CLASS}`;

export const FLOATING_PANEL_OVERLAY_CLASS = `bg-overlay-dim ${NO_MOTION_CLASS}`;
