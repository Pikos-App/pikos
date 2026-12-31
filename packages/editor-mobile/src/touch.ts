// Where a phone's editor differs from a browser's, so writing feels like the rest of iOS.

import type { Editor } from "@tiptap/core";

/** In document positions, about 80,000 words: under it, WebKit splits a line within a frame or two. */
const SLOW_ENTER_SIZE = 500_000;

const isSlowToSplit = (view: Editor["view"]) => view.state.doc.content.size > SLOW_ENTER_SIZE;

/**
 * Keeps ProseMirror out of Enter's keydown on a long page, for `splitWithoutWebKit` to handle. On iOS
 * ProseMirror lets WebKit split the line, since stopping the keydown confuses the keyboard, then undoes
 * that and splits it again. Each lays out the whole page.
 */
export function leaveEnterToSplit(view: Editor["view"], event: KeyboardEvent): boolean {
  // Not Shift, which the phone's keyboard reports as held whenever it is about to write a capital.
  const isShortcut = event.ctrlKey || event.altKey || event.metaKey;

  return event.key === "Enter" && !isShortcut && !event.isComposing && isSlowToSplit(view);
}

/** Does what Enter, or Shift+Enter, does in place of WebKit's own split of the line, on a long page. */
export function splitWithoutWebKit(view: Editor["view"], event: InputEvent): boolean {
  const isLineBreak = event.inputType === "insertLineBreak";
  const isEnter = (event.inputType === "insertParagraph" || isLineBreak) && !event.isComposing;
  if (!isEnter || !isSlowToSplit(view)) return false;

  const enter = new KeyboardEvent("keydown", { key: "Enter", shiftKey: isLineBreak });
  const isHandled = view.someProp("handleKeyDown", (handle) => handle(view, enter)) ?? false;
  if (isHandled) event.preventDefault();

  return isHandled;
}

/** How much of the visible page stays clear below the line being typed, as on the desktop. */
const ROOM_SHARE = 1 / 3;

/**
 * Keeps the line being typed off the formatting bar. ProseMirror asks this only when a transaction
 * scrolls to its selection, as typing does and a tap doesn't, so the page never moves under a finger.
 * It returns false, so ProseMirror's own scroll still brings in a caret above the screen.
 */
export function keepRoomBelowCaret(view: Editor["view"]): boolean {
  const { empty, head } = view.state.selection;
  if (!empty) return false;

  const roomLine = window.innerHeight * (1 - ROOM_SHARE);
  const below = view.coordsAtPos(head).bottom - roomLine;
  if (below > 0) window.scrollBy(0, below);

  return false;
}

/**
 * Keeps the caret on screen as the page gets shorter, which is how the keyboard arrives. A line that
 * stays in view doesn't move.
 */
export function revealCaretWhenCovered({ state, view }: Editor): void {
  if (!view.hasFocus()) return;

  const below = view.coordsAtPos(state.selection.head).bottom - window.innerHeight;
  if (below > 0) window.scrollBy(0, below);
}

/**
 * Ticks a checkbox and nothing else. Tiptap's own handler focuses the document first, which on a
 * phone raises the keyboard over a list someone is only ticking off.
 */
export function tickWithoutTyping(editor: Editor, event: Event): void {
  const checkbox = event.target;
  const isTick = checkbox instanceof HTMLInputElement && checkbox.type === "checkbox";
  const item = isTick ? checkbox.closest("li") : null;
  if (!item || !editor.isEditable) return;

  const { doc, tr } = editor.state;
  const $inside = doc.resolve(editor.view.posAtDOM(item, 0));
  for (let { depth } = $inside; depth > 0; depth -= 1) {
    const node = $inside.node(depth);
    if (node.type.name !== "taskItem") continue;

    event.stopPropagation();
    const checked = (checkbox as HTMLInputElement).checked;
    editor.view.dispatch(
      tr.setNodeMarkup($inside.before(depth), undefined, { ...node.attrs, checked })
    );
    return;
  }
}

/** WebKit writes the look of a copied link into the HTML it pastes, underline included, which would
 *  be stored as underlined text. An underline of the writer's own is a tag, and stays. */
export function withoutLinkUnderlines(html: string): string {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  for (const element of body.querySelectorAll<HTMLElement>("a, a *")) {
    element.style.textDecoration = "";
  }

  return body.innerHTML;
}
