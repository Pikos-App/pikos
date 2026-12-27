import type { PageStatus } from "@pikos/core";
// Imperative bridge between page-list drag and the calendar grid's drop preview. The week or
// month grid registers a function that maps cursor coords to a drop target (and updates its own
// preview); the page list's drag handler calls it on every mousemove. Lives outside UIContext
// because the imperative-ref pattern is calendar-specific noise for the rest of the UI.
import { createContext, type ReactNode, useContext, useRef, useState } from "react";

/** Where a page let go over the calendar lands. A slot (`start`, a timed or all-day wall-clock
 *  string) is the week grid's: the page takes that time or that all-day day. A `day` is a month
 *  cell's, which has no hours, so the page keeps its own time and moves to that day. */
export type CalendarDropTarget = { start: string } | { day: string };

export type ExternalDragUpdater = (
  clientX: number,
  clientY: number,
  folderColor: string | undefined,
  durationMs?: number,
  title?: string,
  status?: PageStatus
) => CalendarDropTarget | null;

export interface CalendarDnDContextValue {
  isDraggingOverCalendar: boolean;
  setIsDraggingOverCalendar: (v: boolean) => void;
  registerExternalDragUpdater: (fn: ExternalDragUpdater | null) => void;
  callExternalDragUpdater: ExternalDragUpdater;
}

const CalendarDnDContext = createContext<CalendarDnDContextValue | null>(null);

export function CalendarDnDProvider({ children }: { children: ReactNode }) {
  const [isDraggingOverCalendar, setIsDraggingOverCalendar] = useState(false);
  const externalDragUpdaterRef = useRef<ExternalDragUpdater | null>(null);

  function registerExternalDragUpdater(fn: ExternalDragUpdater | null) {
    externalDragUpdaterRef.current = fn;
  }

  const callExternalDragUpdater: ExternalDragUpdater = (
    clientX,
    clientY,
    folderColor,
    durationMs,
    title,
    status
  ) =>
    externalDragUpdaterRef.current?.(clientX, clientY, folderColor, durationMs, title, status) ??
    null;

  const value: CalendarDnDContextValue = {
    callExternalDragUpdater,
    isDraggingOverCalendar,
    registerExternalDragUpdater,
    setIsDraggingOverCalendar,
  };

  return <CalendarDnDContext.Provider value={value}>{children}</CalendarDnDContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useCalendarDnD(): CalendarDnDContextValue {
  const ctx = useContext(CalendarDnDContext);
  if (!ctx) throw new Error("useCalendarDnD must be used within <CalendarDnDProvider>");
  return ctx;
}
