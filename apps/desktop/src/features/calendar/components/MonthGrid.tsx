import type { MonthCell, PageSummary } from "@pikos/core";
import { placeMonthWeek } from "@pikos/core";
import { format } from "date-fns";
import { useRef } from "react";

import { cn } from "@/lib/utils";
import { usePages } from "@/shared/context/PagesContext";

import { useMonthDrag } from "../hooks/useMonthDrag";
import { CHIP_HEIGHT_CLASS, WEEKEND_TINT_CLASS } from "../utils/calendarColors";
import { MonthEventChip } from "./MonthEventChip";

interface MonthGridProps {
  weeks: MonthCell[][];
  pages: PageSummary[];
  onPageDoubleClick: (pageId: string) => void;
  onOpenDay: (day: Date) => void;
  /** With `originalDate` the moved chip is a later date of a repeating page, as on the week grid. */
  onReschedule: (pageId: string, start: string, end?: string, originalDate?: string) => void;
}

function weekdayLabels(week: MonthCell[]): string[] {
  return week.map((cell) => format(cell.date, "EEE"));
}

/**
 * Width of a bar drawn in its first cell and reaching across the next ones: each
 * further cell adds its content width plus the gutter between two cells' contents,
 * which is a cell's `px-1` on both sides and its `border-l`. Change those and this
 * goes with them. The cell clips only vertically so the bar can cross; the bar is
 * `relative` so the later cells' backgrounds paint under it.
 */
function barWidth(spanCols: number): string | undefined {
  if (spanCols === 1) return undefined;

  return `calc(${spanCols} * 100% + ${spanCols - 1} * (var(--spacing) * 2 + 1px))`;
}

/**
 * Month view: the visible month padded to whole weeks, each cell listing chips with a "+K more"
 * pill at the cap. A page moves between days here, from a chip or from the list beside it, and
 * keeps its time. No resize or drag-to-create: a month cell has no time axis, so the time grid
 * stays the place for setting a time, and every path out of month view lands there.
 */
export function MonthGrid({
  onOpenDay,
  onPageDoubleClick,
  onReschedule,
  pages,
  weeks,
}: MonthGridProps) {
  const { folders } = usePages();
  const gridRef = useRef<HTMLDivElement>(null);
  const { draggingKey, dropRange, handleChipDragStart } = useMonthDrag({ gridRef, onReschedule });
  // Same folder-to-colour source as the week grid's all-day section, so a page keeps one colour.
  const folderColorMap = new Map(
    folders.flatMap((f) => (f.color ? [[f.id, f.color] as [string, string]] : []))
  );
  const headerCells = weeks[0] ? weekdayLabels(weeks[0]) : [];

  return (
    <div aria-label="Month calendar" className="flex min-h-0 flex-1 flex-col" role="region">
      <div className="flex border-b border-border-grid">
        {headerCells.map((label) => (
          <div className="flex-1 py-1 text-center text-sm font-medium text-subtle" key={label}>
            {label}
          </div>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" ref={gridRef}>
        {weeks.map((week, row) => (
          <div className="flex min-h-24 flex-1" key={week[0]?.key}>
            {placeMonthWeek(
              pages,
              week.map((cell) => cell.date)
            ).map(({ lanes, overflowCount }, col) => {
              const cell = week[col]!;
              const weekend = cell.date.getDay() === 0 || cell.date.getDay() === 6;
              const day = format(cell.date, "yyyy-MM-dd");
              const isDropTarget =
                dropRange !== null && day >= dropRange.from && day <= dropRange.to;
              return (
                // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the cell is a pointer convenience surface, not a control: it must not take a button role because it contains real buttons (the day number, the chips, the overflow pill), and the day-number button is the keyboard-reachable equivalent of clicking it
                <div
                  aria-label={`Events on ${format(cell.date, "EEEE MMMM d, yyyy")}`}
                  className={cn(
                    "flex min-w-0 flex-1 flex-col gap-px overflow-x-visible overflow-y-clip border-t border-l border-border-grid px-1 pb-1",
                    weekend && WEEKEND_TINT_CLASS,
                    !cell.inMonth && "bg-muted/40",
                    isDropTarget && "bg-accent/30"
                  )}
                  data-drop-target={isDropTarget || undefined}
                  data-month-day={day}
                  key={cell.key}
                  onClick={() => onOpenDay(cell.date)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    onOpenDay(cell.date);
                  }}
                >
                  <button
                    aria-label={`Go to ${format(cell.date, "EEEE MMMM d, yyyy")}`}
                    className={cn(
                      "type-ui-sm mx-auto my-0.5 flex h-[calc(24px*var(--ui-text-scale,1))] min-w-[calc(24px*var(--ui-text-scale,1))] shrink-0 items-center justify-center rounded-full px-1 tabular-nums transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      cell.inMonth ? "text-foreground" : "text-muted-foreground/60",
                      cell.isToday && "bg-interactive-fill font-semibold text-white"
                    )}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenDay(cell.date);
                    }}
                  >
                    {format(cell.date, "d")}
                  </button>

                  {lanes.map((bar, lane) =>
                    bar ? (
                      <MonthEventChip
                        event={bar.event}
                        folderColor={
                          bar.event.page.folderId
                            ? folderColorMap.get(bar.event.page.folderId)
                            : undefined
                        }
                        isBeingDragged={draggingKey === bar.event.key}
                        key={bar.event.key}
                        onDoubleClick={onPageDoubleClick}
                        onDragStart={handleChipDragStart}
                        startShownAbove={bar.event.continuesBefore && row > 0}
                        width={barWidth(bar.spanCols)}
                      />
                    ) : (
                      <div aria-hidden className={cn(CHIP_HEIGHT_CLASS, "shrink-0")} key={lane} />
                    )
                  )}

                  {overflowCount > 0 && (
                    <button
                      className="type-ui-sm shrink-0 truncate rounded-sm px-1 text-left text-subtle transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenDay(cell.date);
                      }}
                    >
                      +{overflowCount} more
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
