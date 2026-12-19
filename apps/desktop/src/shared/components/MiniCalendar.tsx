import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";
import { useNow } from "@/shared/hooks/useNow";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAY_ABBRS_SUNDAY = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const DAY_ABBRS_MONDAY = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** Height of the header, weekday letters and six weeks, for parents that hold it so a five-week
 *  month doesn't shift what sits below. */
export const CAL_HEIGHT = `calc(${26 + 20 + 6 * 28}px * var(--ui-text-scale, 1))`;

const NAV_BUTTON_CLASS =
  "flex size-[calc(22px*var(--ui-text-scale,1))] items-center justify-center rounded-md text-text-secondary focus-ring hover:bg-surface-popover-hover hover:text-foreground";

interface MiniCalendarProps {
  year: number;
  month: number;
  selectedDate: Date | null;
  /** A day shown but not yet chosen, as the typed line reads it. */
  ringedDate?: Date | null;
  onSelect: (date: Date) => void;
  onPrev: () => void;
  onNext: () => void;
  weekStartsOn?: 0 | 1;
}

export function MiniCalendar({
  month,
  onNext,
  onPrev,
  onSelect,
  ringedDate = null,
  selectedDate,
  weekStartsOn = 1,
  year,
}: MiniCalendarProps) {
  const today = useNow();
  const rawDay = new Date(year, month, 1).getDay();
  const firstDayOfWeek = (rawDay - weekStartsOn + 7) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const dayAbbrs = weekStartsOn === 1 ? DAY_ABBRS_MONDAY : DAY_ABBRS_SUNDAY;

  const cells: (number | null)[] = [];
  for (let dayOfWeek = 0; dayOfWeek < firstDayOfWeek; dayOfWeek++) cells.push(null);
  for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) cells.push(dayNum);
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <div className="select-none">
      <div className="mb-[calc(2px*var(--ui-text-scale,1))] flex h-[calc(24px*var(--ui-text-scale,1))] items-center">
        <span className="flex-1 text-base font-semibold">
          {MONTH_NAMES[month]} {year}
        </span>
        <button aria-label="Previous month" className={NAV_BUTTON_CLASS} onClick={onPrev}>
          <ChevronLeft size={14} />
        </button>
        <button aria-label="Next month" className={NAV_BUTTON_CLASS} onClick={onNext}>
          <ChevronRight size={14} />
        </button>
      </div>

      <div className="grid grid-cols-7">
        {dayAbbrs.map((day) => (
          <div
            className="text-center text-3xs leading-[calc(20px*var(--ui-text-scale,1))] font-medium text-text-tertiary"
            key={day}
          >
            {day}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7">
        {cells.map((dayNum, cellIdx) => {
          if (dayNum === null)
            return (
              <div className="h-[calc(28px*var(--ui-text-scale,1))]" key={`blank-${cellIdx}`} />
            );

          const isTodayDate =
            year === today.getFullYear() &&
            month === today.getMonth() &&
            dayNum === today.getDate();
          const isSelected =
            selectedDate !== null &&
            selectedDate.getFullYear() === year &&
            selectedDate.getMonth() === month &&
            selectedDate.getDate() === dayNum;
          const isRinged =
            ringedDate !== null &&
            ringedDate.getFullYear() === year &&
            ringedDate.getMonth() === month &&
            ringedDate.getDate() === dayNum;

          return (
            <button
              aria-label={`${MONTH_NAMES[month]} ${dayNum}, ${year}`}
              aria-pressed={isSelected}
              className="group flex h-[calc(28px*var(--ui-text-scale,1))] w-full items-center justify-center rounded-md focus-ring"
              data-ringed={isRinged || undefined}
              data-today={isTodayDate || undefined}
              key={dayNum}
              onClick={() => onSelect(new Date(year, month, dayNum))}
            >
              <span
                className={cn(
                  "flex size-[calc(24px*var(--ui-text-scale,1))] items-center justify-center rounded-full text-base tabular-nums transition-colors",
                  isRinged && "ring-[1.5px] ring-action",
                  isSelected
                    ? "bg-action font-semibold text-text-inverse"
                    : isTodayDate
                      ? "font-semibold text-action group-hover:bg-surface-popover-hover"
                      : "text-foreground group-hover:bg-surface-popover-hover"
                )}
              >
                {dayNum}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
