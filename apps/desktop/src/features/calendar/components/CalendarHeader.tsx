import type { CalendarDayCount, CalendarViewMode } from "@pikos/core";
import { buildCalendarDays } from "@pikos/core";
import { format, isSameDay, isSameMonth, isWithinInterval, startOfDay } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { KeyboardShortcut } from "@/shared/components/KeyboardShortcut";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { useNow } from "@/shared/hooks/useNow";
import { useWindowButtonsOverlay } from "@/shared/hooks/useWindowButtonsOverlay";

interface CalendarHeaderProps {
  dayCount: CalendarDayCount;
  onNextWeek: () => void;
  onPrevWeek: () => void;
  onToday: () => void;
  referenceDate: Date;
  viewMode: CalendarViewMode;
}

export function CalendarHeader({
  dayCount,
  onNextWeek,
  onPrevWeek,
  onToday,
  referenceDate,
  viewMode,
}: CalendarHeaderProps) {
  const isMonth = viewMode === "month";
  const isDay = viewMode === "day";
  const { weekStart } = useAppSettings();
  const windowButtonsOverlay = useWindowButtonsOverlay();
  const visibleDays = buildCalendarDays(referenceDate, dayCount, weekStart);
  const first = visibleDays[0]!;
  const last = visibleDays[visibleDays.length - 1]!;
  const today = startOfDay(useNow());
  // Month view's Today button tracks the visible month, not the week, or it stays live all month.
  const isCurrentPeriod = isMonth
    ? isSameMonth(today, referenceDate)
    : isWithinInterval(today, { end: last, start: first });
  const unit = isMonth ? "month" : isDay ? "day" : "week";

  const monthTitle = format(isMonth ? referenceDate : first, "MMMM yyyy");
  const rangeLabel = isMonth ? null : formatVisibleRange(first, last);

  return (
    <>
      <h2
        aria-label={`Visible ${unit}`}
        aria-live="polite"
        // One line high and wrapping, so a range that doesn't fit drops out whole.
        className="type-heading-sm flex h-[1lh] min-w-0 flex-1 flex-wrap content-start items-baseline gap-x-2 overflow-hidden pl-1 whitespace-nowrap"
        data-tauri-drag-region={windowButtonsOverlay || undefined}
        title={rangeLabel ? `${monthTitle}, ${rangeLabel}` : monthTitle}
      >
        <span className="type-heading-sm shrink-0 font-semibold! text-foreground">
          {monthTitle}
        </span>
        {rangeLabel && " "}
        {rangeLabel && (
          <span className="type-heading-sm font-normal! text-text-tertiary tabular-nums">
            {rangeLabel}
          </span>
        )}
      </h2>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label="Go to today"
            className="type-ui"
            disabled={isCurrentPeriod}
            onClick={onToday}
          >
            Today
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          <span className="inline-flex items-center gap-1.5">
            Go to today <KeyboardShortcut shortcut="t" />
          </span>
        </TooltipContent>
      </Tooltip>
      <div className="flex items-center">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={`Previous ${unit}`}
              onClick={onPrevWeek}
              size="icon"
              variant="ghost"
            >
              <ChevronLeft size={16} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="inline-flex items-center gap-1.5">
              Previous {unit} <KeyboardShortcut shortcut="ArrowLeft" />
            </span>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button aria-label={`Next ${unit}`} onClick={onNextWeek} size="icon" variant="ghost">
              <ChevronRight size={16} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="inline-flex items-center gap-1.5">
              Next {unit} <KeyboardShortcut shortcut="ArrowRight" />
            </span>
          </TooltipContent>
        </Tooltip>
      </div>
    </>
  );
}

/** "Sep 14–20", "Sep 28–Oct 4" or, for one day, "Tue, Sep 15". The title beside it holds the
 * year, so the range drops it. */
function formatVisibleRange(first: Date, last: Date): string {
  const isOneDay = isSameDay(first, last);
  if (isOneDay) return format(first, "EEE, MMM d");

  const lastFormat = isSameMonth(first, last) ? "d" : "MMM d";

  return `${format(first, "MMM d")}–${format(last, lastFormat)}`;
}
