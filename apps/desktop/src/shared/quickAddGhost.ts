/** Where the page Quick Add is reading would land, while it reads a time: the calendar draws it
 *  from here, so a keystroke redraws the outline alone and never the week. */
export interface QuickAddLanding {
  start: string;
  end: string | null;
  folderColor: string | undefined;
}

let landing: QuickAddLanding | null = null;
const listeners = new Set<() => void>();

export function showQuickAddLanding(next: QuickAddLanding | null): void {
  const isSame =
    landing?.start === next?.start &&
    landing?.end === next?.end &&
    landing?.folderColor === next?.folderColor;
  if (isSame) return;

  landing = next;
  for (const listener of listeners) listener();
}

export function quickAddLanding(): QuickAddLanding | null {
  return landing;
}

export function subscribeQuickAddLanding(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
