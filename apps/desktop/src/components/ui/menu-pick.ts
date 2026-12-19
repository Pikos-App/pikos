import type { PointerEvent } from "react";

/**
 * Marks the item whose pick closes its menu, so app.css blinks its highlight once as the menu
 * fades, the way a Mac menu confirms a pick. A pick that keeps the menu open (its handler prevents
 * the default) isn't marked, or the next close would blink it.
 */
export function markPicked<E extends Event>(onSelect?: (event: E) => void): (event: E) => void {
  return (event) => {
    onSelect?.(event);
    const isClosing = !event.defaultPrevented;
    if (isClosing && event.currentTarget instanceof HTMLElement) {
      event.currentTarget.setAttribute("data-picked", "");
    }
  };
}

/**
 * A picked menu stays mounted while it fades, without pointer events, so the browser tells the
 * item under the pointer that the pointer left. Radix answers a leave by focusing the menu, which
 * would pull focus back from wherever the pick sent it, as a rename's field, and end that.
 */
export function ignoreLeaveWhileClosing(event: PointerEvent<HTMLElement>) {
  const menu = event.currentTarget.closest('[role="menu"]');
  const isClosing = menu?.getAttribute("data-state") === "closed";
  if (isClosing) event.preventDefault();
}
