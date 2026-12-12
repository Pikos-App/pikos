import type { CalendarDayCount, CalendarViewMode } from "@pikos/core";
import { buildCalendarDays } from "@pikos/core";
import { format, isSameDay, isSameMonth, isWithinInterval, startOfDay } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { KeyboardShortcut } from "@/shared/components/KeyboardShortcut";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/shared/components/segmented";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { useNow } from "@/shared/hooks/useNow";

interface CalendarHeaderProps {
  dayCount: CalendarDayCount;
  onNextWeek: () => void;
  onPrevWeek: () => void;
  onToday: () => void;
  referenceDate: Date;
  viewMode: CalendarViewMode;
  onViewModeChange: (v: CalendarViewMode) => void;
}

const VIEW_SEGMENTS: { label: string; mode: CalendarViewMode }[] = [
  { label: "Day", mode: "day" },
  { label: "Week", mode: "time" },
  { label: "Month", mode: "month" },
];

export function CalendarHeader({
  dayCount,
  onNextWeek,
  onPrevWeek,
  onToday,
  onViewModeChange,
  referenceDate,
  viewMode,
}: CalendarHeaderProps) {
  const isMonth = viewMode === "month";
  const isDay = viewMode === "day";
  const { weekStart } = useAppSettings();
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
        className="flex min-w-0 flex-1 items-baseline gap-2 truncate pl-1"
        title={rangeLabel ? `${monthTitle}, ${rangeLabel}` : monthTitle}
      >
        <span className="type-heading-sm font-semibold! text-foreground">{monthTitle}</span>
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
            aria-label={isDay ? "Jump to today" : `Jump to current ${unit}`}
            className="type-ui h-[calc(1.5rem*var(--ui-text-scale,1))] px-2 shadow-none"
            disabled={isCurrentPeriod}
            onClick={onToday}
            size="sm"
            variant="outline"
          >
            Today
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          <span className="inline-flex items-center gap-1.5">
            Today <KeyboardShortcut shortcut="t" />
          </span>
        </TooltipContent>
      </Tooltip>
      <div className="flex items-center">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label={`Previous ${unit}`}
              className="ui-control"
              onClick={onPrevWeek}
              size="icon"
              variant="ghost"
            >
              <ChevronLeft size={14} />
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
            <Button
              aria-label={`Next ${unit}`}
              className="ui-control"
              onClick={onNextWeek}
              size="icon"
              variant="ghost"
            >
              <ChevronRight size={14} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="inline-flex items-center gap-1.5">
              Next {unit} <KeyboardShortcut shortcut="ArrowRight" />
            </span>
          </TooltipContent>
        </Tooltip>
      </div>
      {/* The day count stays a preference (Settings → Calendar days shown); Week shows that many. */}
      <div aria-label="Calendar span" className={SEGMENT_TRACK_CLASS} role="group">
        {VIEW_SEGMENTS.map(({ label, mode }) => (
          <button
            aria-label={`${label} view`}
            aria-pressed={viewMode === mode}
            className={cn(segmentClass(viewMode === mode), "type-ui px-2.5")}
            key={mode}
            onClick={() => onViewModeChange(mode)}
            type="button"
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );
}

/** "Sep 14 – 20", "Sep 28 – Oct 4" or, for one day, "Tue, Sep 15". The title beside it holds the
 * year, so the range drops it. */
function formatVisibleRange(first: Date, last: Date): string {
  const isOneDay = isSameDay(first, last);
  if (isOneDay) return format(first, "EEE, MMM d");

  const lastFormat = isSameMonth(first, last) ? "d" : "MMM d";

  return `${format(first, "MMM d")} – ${format(last, lastFormat)}`;
}
