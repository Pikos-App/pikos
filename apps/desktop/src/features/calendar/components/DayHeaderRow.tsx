import { format, isSameDay } from "date-fns";

import { cn } from "@/lib/utils";

import { WEEKEND_TINT_CLASS } from "../utils/calendarColors";
import { CALENDAR_GUTTER_WIDTH } from "../utils/gutterWidth";

/** Every date sits in the box today's circle fills, so the header is one height whichever week
 *  shows. Its digits are trimmed to their cap height and baseline, so they sit on the circle's
 *  centre rather than the line box's, which hangs low. */
const DAY_NUMBER_BOX =
  "inline-flex size-[calc(20px*var(--ui-text-scale,1))] items-center justify-center type-body-sm font-semibold! tabular-nums";

function isWeekend(day: Date) {
  const d = day.getDay();
  return d === 0 || d === 6;
}

export interface DayHeaderRowProps {
  days: Date[];
  today: Date;
  onCreateDragStart: (args: { clientX: number; clientY: number; dayIndex: number }) => void;
}

/** A press on a header cell starts the same drag-to-create as the all-day strip below, so the header
 *  still creates when the all-day section is scrolled past the fold. */
export function DayHeaderRow({ days, onCreateDragStart, today }: DayHeaderRowProps) {
  return (
    <div className="flex shrink-0 border-t border-b border-border-grid">
      <div className={cn(CALENDAR_GUTTER_WIDTH, "shrink-0")} />
      {days.map((day, i) => {
        const isToday = isSameDay(day, today);
        return (
          <div
            aria-label={format(day, "EEEE, MMMM d")}
            className={cn(
              "flex min-w-0 flex-1 cursor-cell items-center justify-center gap-1.5 border-l border-border-grid py-1 first:border-l-0",
              isWeekend(day) && WEEKEND_TINT_CLASS
            )}
            key={day.toISOString()}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              e.preventDefault();
              onCreateDragStart({ clientX: e.clientX, clientY: e.clientY, dayIndex: i });
            }}
            role="button"
            tabIndex={-1}
          >
            <span className={cn("text-sm font-medium", isToday ? "text-action" : "text-subtle")}>
              {format(day, "EEE")}
            </span>
            <span
              className={cn(
                DAY_NUMBER_BOX,
                isToday ? "rounded-full bg-interactive-fill text-white" : "text-foreground"
              )}
            >
              <span className="[text-box:trim-both_cap_alphabetic]">{format(day, "d")}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}
