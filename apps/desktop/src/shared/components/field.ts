/** The app's one text field: the chip fill, no border, a 4pt corner and a soft teal ring while it
 *  has focus. Text named in place, like a page's title or a folder renamed in the sidebar, takes
 *  no field at all, since the text is already where it lives. */
export const FIELD_CLASS =
  "h-[calc(26px*var(--ui-text-scale,1))] rounded-sm bg-surface-chip px-2 text-base text-foreground outline-none placeholder:text-subtle dark:placeholder:text-text-secondary focus:ring-2 focus:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50";
