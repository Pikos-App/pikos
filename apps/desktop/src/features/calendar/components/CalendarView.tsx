import type { PageSummary } from "@pikos/core";
import { isSameDay } from "date-fns";
import { type CSSProperties, useEffect, useState } from "react";

import { useCalendarDate } from "@/shared/context/CalendarDateContext";
import {
  calendarTextScale,
  calendarZoom,
  useCalendarSettings,
} from "@/shared/context/CalendarSettingsContext";
import { usePages } from "@/shared/context/PagesContext";
import { useSeriesMove } from "@/shared/context/SeriesMoveContext";
import { useUI } from "@/shared/context/UIContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useCalendarExpansionHold, useWorkspace } from "@/shared/context/WorkspaceContext";
import { useNow } from "@/shared/hooks/useNow";
import { useRecurrenceExpansion } from "@/shared/hooks/useRecurrenceExpansion";
import { createLogger } from "@/shared/logger";
import { useCachedRange } from "@/shared/viewCache/useCachedRange";

import { useCalendarPageCreate } from "../hooks/useCalendarPageCreate";
import { useCalendarRange } from "../hooks/useCalendarRange";
import { CALENDAR_GUTTER_VAR, CALENDAR_ZOOM_VAR, calendarGutterPx } from "../utils/gutterWidth";
import { MonthGrid } from "./MonthGrid";
import { WeekGrid } from "./WeekGrid";

const log = createLogger("CalendarView");

const NO_PAGES: PageSummary[] = [];

/** Reads the visible range's pages from the view cache and expands rrule rules into virtual occurrences. */
export function CalendarView() {
  const {
    deletePage,
    expandRecurrenceRange,
    flushPage,
    getPage,
    listOverridesForRules,
    overridesVersion,
    recurrenceRules,
  } = usePages();
  const { dropDates, moveOccurrence } = useSeriesMove();
  const { on } = useWorkspace();
  const { openPage } = useUI();
  const { setReferenceDate } = useCalendarDate();
  const { hiddenIds } = useUndoDelete();
  const { setViewMode, textSize: calendarTextSize } = useCalendarSettings();

  const [autoOpenPageId, setAutoOpenPageId] = useState<string | null>(null);
  const { createAllDayPage, createTimedPage } = useCalendarPageCreate(setAutoOpenPageId);

  // A deleted page gives up its claim on the auto-open. The block clears it by reporting its
  // popover closed, but deleting from that popover unmounts the block first, and restoring the
  // page would then match again and reopen the naming popover.
  useEffect(() => {
    return on("page:deleted", (id) => {
      setAutoOpenPageId((current) => (current === id ? null : current));
    });
  }, [on]);

  useEffect(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  }, []);

  const { days, isMonth, monthWeeks, neighbours, shown, stepDays } = useCalendarRange();
  const today = useNow();
  const isCurrentWeek = days.some((d) => isSameDay(d, today));

  const cachedRange = useCachedRange(shown?.[0] ?? null, shown?.[1] ?? null, neighbours);
  const visiblePages = (cachedRange?.pages ?? NO_PAGES).filter((p) => !hiddenIds.has(p.id));

  const expansionHold = useCalendarExpansionHold();
  const expandedPages = useRecurrenceExpansion({
    days,
    expandRecurrenceRange,
    hold: expansionHold,
    listOverridesForRules,
    margin: stepDays,
    overridesVersion,
    pages: visiblePages,
    recurrenceRules,
  });

  function handlePageDoubleClick(pageId: string) {
    openPage(pageId);
  }

  /** Month view's only navigation: land on the picked day in the time grid. */
  function handleOpenDay(day: Date) {
    setReferenceDate(day);
    setViewMode("time");
  }

  /**
   * Drag-to-reschedule or resize. With `originalDate` the block is a virtual rrule occurrence
   * sharing the head's id, so a write to the page would corrupt the head's denorm.
   */
  function handleReschedule(pageId: string, start: string, end?: string, originalDate?: string) {
    if (originalDate) {
      const rule = recurrenceRules.find((r) => r.pageId === pageId);
      if (!rule) return;
      moveOccurrence({ end, originalDate, pageId, ruleId: rule.id, start });
      return;
    }

    dropDates([{ end, pageId, start }]);
  }

  /**
   * Called after the auto-opened popover closes by any path. A page never given a title is
   * deleted so blank pages don't pile up; an explicit title, or Enter (which commits "Untitled"),
   * keeps it. Flushes the pending title write, then reads the persisted page from the adapter to
   * avoid racing React's effect scheduler.
   */
  function handleAutoOpenConsumed() {
    const id = autoOpenPageId;
    setAutoOpenPageId(null);
    if (!id) return;
    void (async () => {
      await flushPage(id);
      const latest = await getPage(id);
      if (latest && !latest.title.trim()) {
        void deletePage(id);
      }
    })().catch((e: unknown) => {
      // The page is kept untitled rather than deleted on a read that may be wrong.
      log.warn(`checking page ${id} for a title failed`, e);
    });
  }

  return (
    // Overriding `--ui-text-scale` here makes the calendar's text size independent of the interface's.
    <div
      className="flex min-h-0 flex-1 flex-col"
      style={
        {
          "--ui-text-scale": calendarTextScale(calendarTextSize),
          [CALENDAR_GUTTER_VAR]: `${calendarGutterPx(calendarTextScale(calendarTextSize))}px`,
          [CALENDAR_ZOOM_VAR]: calendarZoom(calendarTextSize),
        } as CSSProperties
      }
    >
      {isMonth ? (
        <MonthGrid
          onOpenDay={handleOpenDay}
          onPageDoubleClick={handlePageDoubleClick}
          onReschedule={handleReschedule}
          pages={expandedPages}
          weeks={monthWeeks}
        />
      ) : (
        <WeekGrid
          autoOpenPageId={autoOpenPageId}
          days={days}
          isCurrentWeek={isCurrentWeek}
          loading={cachedRange?.loading ?? false}
          onAutoOpenConsumed={handleAutoOpenConsumed}
          onCreateAllDay={createAllDayPage}
          onCreatePage={(_day, start, end) => createTimedPage(start, end)}
          onPageDoubleClick={handlePageDoubleClick}
          onReschedule={handleReschedule}
          pages={expandedPages}
        />
      )}
    </div>
  );
}
