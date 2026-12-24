import { Keycap } from "./Keycap";

/** A tooltip's keycap, drawn for the tooltip's inverted ground. */
export function KeyboardShortcut({ shortcut }: { shortcut: string }) {
  return <Keycap combo={shortcut} tone="inverse" />;
}
