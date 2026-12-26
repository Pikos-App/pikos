/**
 * Marks `scroller` with the sides it has more content past, as `data-more-below`, `data-more-left`
 * and `data-more-right`, for the fades that say so. Pass it as the scroller's `ref`.
 */
export function markHiddenContent(scroller: HTMLElement | null): (() => void) | undefined {
  if (!scroller) return;

  const update = () => {
    const { clientHeight, clientWidth, scrollHeight, scrollLeft, scrollTop, scrollWidth } =
      scroller;
    // A scroll position can rest a fraction of a pixel short of the end.
    scroller.toggleAttribute("data-more-below", scrollTop + clientHeight < scrollHeight - 1);
    scroller.toggleAttribute("data-more-left", scrollLeft > 1);
    scroller.toggleAttribute("data-more-right", scrollLeft + clientWidth < scrollWidth - 1);
  };

  const sizes = new ResizeObserver(update);
  const contents = new MutationObserver(update);
  sizes.observe(scroller);
  contents.observe(scroller, { characterData: true, childList: true, subtree: true });
  scroller.addEventListener("scroll", update, { passive: true });
  update();

  return () => {
    sizes.disconnect();
    contents.disconnect();
    scroller.removeEventListener("scroll", update);
  };
}
