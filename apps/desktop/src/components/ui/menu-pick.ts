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
