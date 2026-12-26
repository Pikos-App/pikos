import { useEffect, useRef } from "react";

import { cn } from "@/lib/utils";

/**
 * The soft edge where a pane's content scrolls under the header above it, as the Mac's scroll edge
 * effect: a fade from the pane's ground, so a line passing under the header dims rather than
 * being sliced. It shows only once the pane has scrolled, so the first line at rest stays whole.
 *
 * Place it first in a scroller that is its own stacking context (`isolate`), so it lies over
 * everything the scroller draws and under anything floating beside it. `groundClass` is the
 * gradient's start, for a scroller off the content ground.
 */
export function ScrollEdge({ groundClass = "from-surface-content" }: { groundClass?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const edge = ref.current;
    const scroller = edge?.parentElement;
    if (!edge || !scroller) return;

    const update = () => {
      const isScrolled = scroller.scrollTop > 0;
      if (edge.hasAttribute("data-scrolled") !== isScrolled) {
        edge.toggleAttribute("data-scrolled", isScrolled);
      }
    };

    update();
    scroller.addEventListener("scroll", update, { passive: true });
    return () => scroller.removeEventListener("scroll", update);
  }, []);

  return (
    <div
      aria-hidden
      className="pointer-events-none sticky top-0 z-40 h-0 opacity-0 [transition:opacity_var(--motion-quick)_var(--ease-out)] data-[scrolled]:opacity-100"
      data-scroll-edge
      ref={ref}
    >
      <div className={cn("h-6 bg-linear-to-b to-transparent", groundClass)} />
    </div>
  );
}
