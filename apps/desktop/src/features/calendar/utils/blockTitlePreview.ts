/** How the title being typed on a calendar block reads, before it's committed. */
export interface BlockTitlePreview {
  title: string;
  folderColor: string | undefined;
  /** The repeat the title names, or null when it names none. */
  rrule: string | null;
}

// Held outside React so a keystroke redraws the block being named and never the week. Keyed by
// block, since one popover can still be fading out as the next opens.
const previews = new Map<string, BlockTitlePreview>();
const listeners = new Set<() => void>();

export function showBlockTitlePreview(key: string, next: BlockTitlePreview | null): void {
  const current = previews.get(key);
  const isSame =
    current?.title === next?.title &&
    current?.folderColor === next?.folderColor &&
    current?.rrule === next?.rrule;
  if (isSame) return;

  if (next) previews.set(key, next);
  else previews.delete(key);
  for (const listener of listeners) listener();
}

export function blockTitlePreview(key: string): BlockTitlePreview | undefined {
  return previews.get(key);
}

export function subscribeBlockTitlePreview(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
