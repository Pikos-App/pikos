/**
 * A callback ref that scrolls a list inside a popover by wheel itself, returning the cleanup.
 *
 * A popover opened from a modal Dialog, like Quick Add, is portaled outside the dialog, and
 * react-remove-scroll's wheel lock cancels native scrolling there, so the list would not move.
 * The listener is native and non-passive because React's onWheel is passive and can't cancel.
 * A ref rather than an effect, because Radix mounts popover content a tick after `open` flips.
 */
export function scrollByWheel(node: HTMLElement | null): (() => void) | undefined {
  if (!node) return;

  const list = node;

  function onWheel(event: WheelEvent) {
    const overflows = list.scrollHeight > list.clientHeight;
    if (!overflows) return;

    event.preventDefault();
    list.scrollTop += event.deltaY;
  }

  list.addEventListener("wheel", onWheel, { passive: false });

  return () => list.removeEventListener("wheel", onWheel);
}
