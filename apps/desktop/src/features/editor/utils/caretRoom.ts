import type { EditorView } from "@tiptap/pm/view";

/** How much of the pane stays clear below the line being typed. */
const ROOM_SHARE = 1 / 3;

/** How far to scroll so a caret whose bottom is at `caretBottom` sits a third of the pane above
 *  its bottom edge, or 0 when it already does. Coordinates are the window's. */
export function caretRoomScroll(
  caretBottom: number,
  pane: { bottom: number; height: number }
): number {
  const roomLine = pane.bottom - pane.height * ROOM_SHARE;

  return Math.max(0, caretBottom - roomLine);
}

/**
 * Keeps the line being typed off the pane's bottom edge. ProseMirror asks this only when a
 * transaction scrolls to its selection, as typing does and a click doesn't, so reading or
 * clicking near the bottom leaves the page still. It returns false, so ProseMirror's own scroll
 * still brings in a caret above the pane; its scroll margin can't do this, as it applies to every
 * scrolling ancestor and would move the window too.
 */
export function keepRoomBelowCaret(view: EditorView, pane: HTMLElement | null): boolean {
  const isCaret = view.state.selection.empty;
  if (!pane || !isCaret) return false;

  const caret = view.coordsAtPos(view.state.selection.head);
  const box = pane.getBoundingClientRect();
  pane.scrollTop += caretRoomScroll(caret.bottom, { bottom: box.bottom, height: box.height });

  return false;
}
