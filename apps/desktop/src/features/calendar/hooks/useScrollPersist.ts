import type { CollapseGeometry } from "@pikos/core";
import { mapHourToY, mapYToHour, VISIBLE_HOURS } from "@pikos/core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { STORAGE_KEYS } from "@/shared/constants/storage";
import { getKeyValueStore } from "@/shared/kv";

const SCROLL_PERSIST_DEBOUNCE_MS = 200;

/** Values under 0.5h are treated as unset: a persisted scrollHour=0 would pin the calendar to midnight. */
const MIN_USABLE_SAVED_HOUR = 0.5;

/** An hour's label is centred on its line, so a scroll that puts the line at the very top
 * cuts the label in half under the all-day row. The saved hour is the one this far below the
 * top, which keeps a restore and the next save on the same hour instead of drifting. */
export const HOUR_LABEL_CLEARANCE_PX = 12;

function scrollTopForHour(hour: number, geometry: CollapseGeometry): number {
  return Math.max(0, mapHourToY(hour, geometry) - HOUR_LABEL_CLEARANCE_PX);
}

/** The longest a calendar with no saved scroll waits for its day's pages before opening without
 *  them, so a range that keeps reloading can't leave the grid at midnight. */
const DAY_WAIT_MS = 400;

/** On the grid once it has scrolled to where it opens, for a test to wait on: until then an hour
 *  measured on screen can still move. */
const OPENED_ATTRIBUTE = "data-scroll-opened";

/** How far the now line stays above the grid's foot when the day's first block pulls the view up. */
const NOW_CLEARANCE_PX = 48;

/**
 * Where a calendar with no saved scroll opens: on the hour of the day's first open block, as far up
 * as keeps now on screen, so the morning about to be lived is in view rather than an empty
 * evening. With no block that early, the hour before now, and never above 7am.
 */
export function openingScrollTop(
  firstOpenHour: number | null,
  now: Date,
  geometry: CollapseGeometry,
  viewportHeight: number
): number {
  const nowHour = now.getHours() + now.getMinutes() / 60;
  const fallbackTop = scrollTopForHour(Math.max(7, Math.floor(nowHour) - 1), geometry);
  if (firstOpenHour === null) return fallbackTop;

  const blockTop = scrollTopForHour(Math.floor(firstOpenHour), geometry);
  const isAlreadyInView = blockTop >= fallbackTop;
  if (isAlreadyInView) return fallbackTop;

  const nowInViewTop = mapHourToY(nowHour, geometry) - viewportHeight + NOW_CLEARANCE_PX;
  return Math.min(fallbackTop, Math.max(blockTop, nowInViewTop));
}

export interface UseScrollPersistOptions {
  calendarScrollRequest: { hour: number; token: number } | null;
  geometry: CollapseGeometry;
  rightPanel: string;
  storageKey?: string;
  /** The hour the day the calendar opens on starts its first open block, for `openingScrollTop`. */
  firstOpenHour?: number | null;
  /** Whether `firstOpenHour` is known yet: with no saved scroll, opening waits for it. */
  isDayLoaded?: boolean;
}

export interface UseScrollPersistResult {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  containerHeight: number;
}

/**
 * Persists the WeekGrid scroll position as an hour offset (0-24), independent of density,
 * debounced on scroll.
 *
 * Restore runs each time rightPanel becomes "calendar" with a measured height, not once per
 * hook lifetime: the calendar mounts behind `hidden` with containerHeight=0 and would never
 * restore. A per-session latch stops resize or geometry changes re-pinning the user's scroll.
 * A view-in-calendar request (single-use token) scrolls to its hour; a plain reveal uses the
 * saved hour, else `openingScrollTop`. A grid scrolled or pressed while it waits for the day stays
 * where it is: opening then would pull a block out from under a drag.
 */
export function useScrollPersist({
  calendarScrollRequest,
  firstOpenHour = null,
  geometry,
  isDayLoaded = true,
  rightPanel,
  storageKey = STORAGE_KEYS.calendarScrollHour,
}: UseScrollPersistOptions): UseScrollPersistResult {
  const scrollRef = useRef<HTMLDivElement>(null);

  // Measured so callers can inflate hour rows when the viewport is taller than the grid.
  const [containerHeight, setContainerHeight] = useState(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setContainerHeight(el.clientHeight);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setContainerHeight(entry.contentRect.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The calendar container has clientHeight=0 while `hidden`, and ResizeObserver isn't guaranteed
  // to re-fire on display: none -> block, so remeasure when the panel becomes visible.
  useLayoutEffect(() => {
    if (rightPanel !== "calendar") return;
    const el = scrollRef.current;
    if (!el) return;
    if (el.clientHeight > 0 && el.clientHeight !== containerHeight) {
      setContainerHeight(el.clientHeight);
    }
  }, [rightPanel, containerHeight]);

  // Gated by the per-session latch (see above); a fresh view-in-calendar token bypasses it.
  const restoredForSessionRef = useRef(false);
  const lastConsumedScrollTokenRef = useRef<number | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (rightPanel !== "calendar") {
      restoredForSessionRef.current = false;
      el?.removeAttribute(OPENED_ATTRIBUTE);
      return;
    }
    if (containerHeight === 0) return;
    if (!el) return;

    const markOpened = () => {
      restoredForSessionRef.current = true;
      el.setAttribute(OPENED_ATTRIBUTE, "");
    };

    if (
      calendarScrollRequest !== null &&
      calendarScrollRequest.token !== lastConsumedScrollTokenRef.current
    ) {
      el.scrollTop = scrollTopForHour(calendarScrollRequest.hour, geometry);
      lastConsumedScrollTokenRef.current = calendarScrollRequest.token;
      markOpened();
      return;
    }

    if (restoredForSessionRef.current) return;

    const raw = getKeyValueStore().getItem(storageKey);
    const saved = raw !== null ? Number(raw) : NaN;
    const hasUsableSaved = Number.isFinite(saved) && saved >= MIN_USABLE_SAVED_HOUR;
    const open = () => {
      el.scrollTop = hasUsableSaved
        ? scrollTopForHour(Math.min(saved, VISIBLE_HOURS), geometry)
        : openingScrollTop(firstOpenHour, new Date(), geometry, el.clientHeight);
      markOpened();
    };
    if (hasUsableSaved || isDayLoaded) {
      open();
      return;
    }

    const timer = setTimeout(open, DAY_WAIT_MS);
    const keepTheirPlace = () => {
      markOpened();
      clearTimeout(timer);
    };
    el.addEventListener("scroll", keepTheirPlace, { once: true, passive: true });
    el.addEventListener("pointerdown", keepTheirPlace, { once: true, passive: true });
    return () => {
      clearTimeout(timer);
      el.removeEventListener("scroll", keepTheirPlace);
      el.removeEventListener("pointerdown", keepTheirPlace);
    };
  }, [
    calendarScrollRequest,
    containerHeight,
    firstOpenHour,
    geometry,
    isDayLoaded,
    rightPanel,
    storageKey,
  ]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let tid: ReturnType<typeof setTimeout> | null = null;
    function handle() {
      if (!el) return;
      if (tid !== null) clearTimeout(tid);
      tid = setTimeout(() => {
        const scrollHour = mapYToHour(el.scrollTop + HOUR_LABEL_CLEARANCE_PX, geometry);
        getKeyValueStore().setItem(storageKey, String(scrollHour));
      }, SCROLL_PERSIST_DEBOUNCE_MS);
    }
    el.addEventListener("scroll", handle, { passive: true });
    return () => {
      el.removeEventListener("scroll", handle);
      if (tid !== null) clearTimeout(tid);
    };
  }, [geometry, storageKey]);

  return { containerHeight, scrollRef };
}
