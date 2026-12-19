import { useState } from "react";

export type BesideSide = "bottom" | "left" | "right";

/** How close a popover may come to the window's edge. */
export const POPOVER_COLLISION_PADDING = 8;

interface Span {
  left: number;
  right: number;
}

/**
 * The side a popover opens on beside its anchor: right when it fits, then left, then below when
 * neither side has room, as at a large text size or in a narrow window. Radix flips only to the
 * opposite side, so a popover wider than either side's room would otherwise open past the
 * window's edge. Below, Radix still flips it above when it must and shifts it along the window.
 */
export function besideSide(anchor: Span, width: number, windowWidth: number, gap: number) {
  const fitsRight = anchor.right + gap + width <= windowWidth - POPOVER_COLLISION_PADDING;
  if (fitsRight) return "right";

  const fitsLeft = anchor.left - gap - width >= POPOVER_COLLISION_PADDING;
  if (fitsLeft) return "left";

  return "bottom";
}

/** `besideSide` for an open popover, measured as its content mounts, before it paints. It
 *  measures in the returned ref, as a portalled popover mounts a render after its parent and an
 *  effect there wouldn't see it. */
export function useBesideSide(
  anchor: (content: HTMLElement) => Element | null | undefined,
  gap: number
): [BesideSide, (content: HTMLElement | null) => void] {
  const [side, setSide] = useState<BesideSide>("right");

  function measure(content: HTMLElement | null) {
    if (!content) return;

    const anchorElement = anchor(content);
    if (!anchorElement) return;

    const windowWidth = document.documentElement.clientWidth;
    setSide(
      besideSide(anchorElement.getBoundingClientRect(), content.offsetWidth, windowWidth, gap)
    );
  }

  return [side, measure];
}
