import type { PageSummary } from "@pikos/core";
import { moveScheduleToDay, parseLocalISO } from "@pikos/core";
import { addDays, differenceInCalendarDays, format } from "date-fns";
import { useEffect, useRef, useState } from "react";

import { useCalendarDnD } from "@/shared/context/CalendarDnDContext";

import { disableSelect, enableSelect } from "../utils/dragSelect";
import { eatNextClick } from "../utils/eatNextClick";

/** The days a drop would cover, `YYYY-MM-DD` both ends, lit while a page is carried. */
interface MonthDropRange {
  from: string;
  to: string;
}

/** The day of the month cell under a point. Each cell carries its day as `data-month-day`, so
 *  this needs none of the grid's row and column arithmetic. */
function monthDayAt(root: HTMLElement, x: number, y: number): string | null {
  for (const cell of root.querySelectorAll<HTMLElement>("[data-month-day]")) {
    const r = cell.getBoundingClientRect();
    if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) {
      return cell.dataset["monthDay"] ?? null;
    }
  }
  return null;
}

function addDayCount(day: string, days: number): string {
  return format(addDays(parseLocalISO(day), days), "yyyy-MM-dd");
}

function sameRange(a: MonthDropRange | null, b: MonthDropRange | null): boolean {
  return a?.from === b?.from && a?.to === b?.to;
}

export interface UseMonthDragOptions {
  gridRef: React.RefObject<HTMLDivElement | null>;
  /** With `originalDate` the chip is a later date of a repeating page, as on the week grid. */
  onReschedule: (pageId: string, start: string, end?: string, originalDate?: string) => void;
}

export interface UseMonthDragResult {
  draggingKey: string | null;
  dropRange: MonthDropRange | null;
  handleChipDragStart: (args: {
    eventKey: string;
    grabX: number;
    grabY: number;
    page: PageSummary;
  }) => void;
}

/**
 * Moves pages between month days. A chip carried to another day moves by as many days as the
 * pointer did from where it was grabbed, so a several-day bar held by its last day lands where
 * that day is let go; a page carried from the list lands on the day under the pointer. Either
 * way it keeps its time and length (`moveScheduleToDay`), and the days it would cover light up.
 */
export function useMonthDrag({ gridRef, onReschedule }: UseMonthDragOptions): UseMonthDragResult {
  const { registerExternalDragUpdater } = useCalendarDnD();
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dropRange, setDropRange] = useState<MonthDropRange | null>(null);
  const dropRangeRef = useRef<MonthDropRange | null>(null);

  function showRange(next: MonthDropRange | null) {
    if (sameRange(dropRangeRef.current, next)) return;
    dropRangeRef.current = next;
    setDropRange(next);
  }

  function handleChipDragStart({
    eventKey,
    grabX,
    grabY,
    page,
  }: {
    eventKey: string;
    grabX: number;
    grabY: number;
    page: PageSummary;
  }) {
    const root = gridRef.current;
    const start = page.scheduledStart;
    const grabDay = root && monthDayAt(root, grabX, grabY);
    if (!root || !start || !grabDay || page.scheduleLocked) return;
    const { originalDate } = page as { originalDate?: string };
    const current = { end: page.scheduledEnd, start };
    const grid: HTMLElement = root;
    const startDay = start.slice(0, 10);
    const grabbed = parseLocalISO(grabDay);

    function landingAt(x: number, y: number) {
      const day = monthDayAt(grid, x, y);
      if (!day) return null;
      const moved = differenceInCalendarDays(parseLocalISO(day), grabbed);
      return moveScheduleToDay(current, addDayCount(startDay, moved));
    }

    disableSelect("dragging-grab");
    setDraggingKey(eventKey);
    let landing: ReturnType<typeof landingAt> = null;

    function onMove(ev: PointerEvent) {
      if (!ev.isPrimary) return;
      landing = landingAt(ev.clientX, ev.clientY);
      showRange(
        landing && {
          from: landing.start.slice(0, 10),
          to: (landing.end ?? landing.start).slice(0, 10),
        }
      );
    }

    function onUp(ev: PointerEvent) {
      if (!ev.isPrimary) return;
      finish();
      eatNextClick();
      if (!landing || landing.start === start) return;
      onReschedule(page.id, landing.start, landing.end, originalDate);
    }

    function onCancel(ev: PointerEvent) {
      if (!ev.isPrimary) return;
      finish();
    }

    function finish() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      enableSelect();
      setDraggingKey(null);
      showRange(null);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  /** Asked on every mousemove of a page carried from the list. Coordinates off the grid, like
   *  the -1, -1 a drag ends with, clear the lit day. */
  function updateExternalDrag(x: number, y: number): { day: string } | null {
    const day = gridRef.current ? monthDayAt(gridRef.current, x, y) : null;
    showRange(day ? { from: day, to: day } : null);
    return day ? { day } : null;
  }

  const externalUpdaterRef = useRef(updateExternalDrag);
  useEffect(() => {
    externalUpdaterRef.current = updateExternalDrag;
  });
  useEffect(() => {
    registerExternalDragUpdater((x, y) => externalUpdaterRef.current(x, y));
    return () => {
      registerExternalDragUpdater(null);
    };
  }, [registerExternalDragUpdater]);

  return { draggingKey, dropRange, handleChipDragStart };
}
