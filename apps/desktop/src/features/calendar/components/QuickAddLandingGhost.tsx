import type { CollapseGeometry } from "@pikos/core";
import { type RefObject, useLayoutEffect, useSyncExternalStore } from "react";

import { quickAddLanding, subscribeQuickAddLanding } from "@/shared/quickAddGhost";

import { chipFolderStyle } from "../utils/calendarColors";
import { landingBox } from "../utils/landingBox";

/** The room kept between the outline and whatever would cover it once scrolled into view. */
const VIEW_MARGIN_PX = 12;

interface QuickAddLandingGhostProps {
  days: Date[];
  geometry: CollapseGeometry;
  compactHeight: number;
  scrollRef: RefObject<HTMLDivElement | null>;
}

/** A dashed outline where the page Quick Add is reading will land. It reads the landing itself, so
 *  typing redraws it and nothing else on the week. */
export function QuickAddLandingGhost({
  compactHeight,
  days,
  geometry,
  scrollRef,
}: QuickAddLandingGhostProps) {
  const landing = useSyncExternalStore(subscribeQuickAddLanding, quickAddLanding);
  const box = landing && landingBox(landing.start, landing.end, days, geometry, compactHeight);

  // The Quick Add panel covers the top of the calendar, so a morning time can land under it. Read
  // from the box, not the drawn outline, which may not have moved yet.
  const boxTop = box?.top;
  const boxHeight = box?.height;
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (boxTop === undefined || boxHeight === undefined || !scroller) return;

    const panel = document.querySelector('[role="dialog"][aria-label="Quick Add"]');
    const scrollerBox = scroller.getBoundingClientRect();
    const visibleTop =
      Math.max(scrollerBox.top, panel?.getBoundingClientRect().bottom ?? 0) + VIEW_MARGIN_PX;
    const visibleBottom = scrollerBox.bottom - VIEW_MARGIN_PX;
    const top = scrollerBox.top + boxTop - scroller.scrollTop;
    const bottom = top + boxHeight;
    if (top < visibleTop) scroller.scrollTop -= visibleTop - top;
    else if (bottom > visibleBottom) scroller.scrollTop += bottom - visibleBottom;
  }, [boxTop, boxHeight, scrollRef]);

  if (!box) return null;

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute z-20 rounded-sm border-[1.5px] border-dashed border-(--event-color) bg-[color-mix(in_srgb,var(--event-color)_8%,transparent)] ease-out motion-safe:animate-in motion-safe:duration-(--motion-quick) motion-safe:fade-in-0"
      data-quick-add-landing
      style={{
        ...chipFolderStyle(landing.folderColor),
        height: box.height,
        left: `calc(${(box.dayIndex / days.length) * 100}% + 2px)`,
        top: box.top,
        width: `calc(${100 / days.length}% - 4px)`,
      }}
    />
  );
}
