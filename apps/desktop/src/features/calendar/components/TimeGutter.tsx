import {
  clampBottomHour,
  clampTopHour,
  formatTime12hParts,
  GRID_END_HOUR,
  GRID_START_HOUR,
  mapDateToY,
  mapHourToY,
} from "@pikos/core";
import { ChevronsDownUp } from "lucide-react";

import { cn } from "@/lib/utils";
import { useCalendarSettings } from "@/shared/context/CalendarSettingsContext";

import { CALENDAR_GUTTER_WIDTH } from "../utils/gutterWidth";

function hourLabel(hour: number): string {
  return formatTime12hParts(hour % 24, 0);
}

/** Half an hour label's height at the default zoom, plus a pixel so the line never grazes it.
 *  A label this close fades out rather than leaving the DOM, so it still holds its place. */
const NOW_LINE_LABEL_CLEARANCE_PX = 8;

/** `now` is null when today isn't in the span, so there's no line to keep clear of. */
export function TimeGutter({ now }: { now: Date | null }) {
  const {
    collapse,
    geometry,
    hoveredBand,
    metrics,
    setBottomCollapsed,
    setBottomHour,
    setHoveredBand,
    setTopCollapsed,
    setTopHour,
  } = useCalendarSettings();

  const labelStart = collapse.topCollapsed ? collapse.topHour : GRID_START_HOUR;
  const labelEnd = collapse.bottomCollapsed ? collapse.bottomHour : GRID_END_HOUR;
  const middleHours: number[] = [];
  for (let h = labelStart; h <= labelEnd; h++) middleHours.push(h);

  const nowY = now ? mapDateToY(now, geometry) : null;
  const isUnderNowLine = (y: number) =>
    nowY !== null && Math.abs(y - nowY) < NOW_LINE_LABEL_CLEARANCE_PX * metrics.zoom;

  // Drag adjusts the top or bottom boundary: live-updates the saved hour, commits on release, and
  // snaps to whole hours so the boundary lands on a label line.
  function startBoundaryDrag(which: "top" | "bottom", clientYStart: number) {
    const hourHeight = metrics.hourHeight;
    const startHour = which === "top" ? collapse.topHour : collapse.bottomHour;
    function onMove(ev: PointerEvent) {
      if (!ev.isPrimary) return;
      const deltaPx = ev.clientY - clientYStart;
      const deltaHours = Math.round(deltaPx / hourHeight);
      if (which === "top") {
        const next = clampTopHour(startHour + deltaHours, collapse.bottomHour);
        if (next !== collapse.topHour) setTopHour(next);
      } else {
        const next = clampBottomHour(startHour + deltaHours, collapse.topHour);
        if (next !== collapse.bottomHour) setBottomHour(next);
      }
    }
    // pointerup and pointercancel end the gesture the same way: the boundary
    // hour already committed on every move, so there is nothing to roll back.
    function onEnd(ev: PointerEvent) {
      if (!ev.isPrimary) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      document.documentElement.classList.remove("dragging-resize");
    }
    document.documentElement.classList.add("dragging-resize");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  }

  return (
    <div
      className={cn(CALENDAR_GUTTER_WIDTH, "relative shrink-0 whitespace-nowrap select-none")}
      style={{ height: geometry.totalHeight }}
    >
      {collapse.topCollapsed ? (
        // Compressed band: two endpoint labels and a chevron, click to expand. The bottom divider matches
        // the day columns so the seam reads as one line across gutter and grid; hover is synced via
        // context so hovering any column lights the gutter.
        <button
          aria-label={`Expand ${hourLabel(0)} to ${hourLabel(collapse.topHour)}`}
          className={cn(
            "absolute inset-x-0 top-0 flex flex-col items-center justify-between",
            "cursor-pointer border-b border-border/60 py-1 text-foreground/70",
            hoveredBand === "top" && "bg-foreground/[0.04]"
          )}
          onClick={() => setTopCollapsed(false)}
          onMouseEnter={() => setHoveredBand("top")}
          onMouseLeave={() => setHoveredBand(null)}
          style={{ height: geometry.topBandHeight }}
          type="button"
        >
          <span className="type-ui-sm">{hourLabel(0)}</span>
          <ChevronsDownUp aria-hidden className="h-3 w-3 text-subtle" strokeWidth={1.5} />
          <span className="type-ui-sm">{hourLabel(collapse.topHour)}</span>
        </button>
      ) : (
        <button
          aria-label={`Collapse ${hourLabel(0)} to ${hourLabel(collapse.topHour)}`}
          className="absolute inset-x-0 top-0 hover:bg-foreground/[0.04]"
          onClick={() => setTopCollapsed(true)}
          style={{ height: geometry.topBandHeight }}
          type="button"
        />
      )}

      {middleHours.map((hour) => {
        const y = mapHourToY(hour, geometry);
        // 12 AM at top of grid pins below the edge so it stays visible; every
        // other label is centred on its hour line.
        const isTopOfGrid = hour === GRID_START_HOUR;
        const isBottomOfGrid = hour === GRID_END_HOUR;
        const isHiddenByNowLine = !isTopOfGrid && !isBottomOfGrid && isUnderNowLine(y);
        // The bottomHour label, when the bottom is collapsed, is the bottom band's; skip it here.
        if (collapse.bottomCollapsed && hour === collapse.bottomHour) return null;
        // The topHour label, when the top is collapsed, is the top band's; skip it here.
        if (collapse.topCollapsed && hour === collapse.topHour) return null;
        // 12 AM at the bottom: anchor to the gutter's bottom edge, since a full-hour-tall box at
        // y=totalHeight would extend the scroll area and leave dead space under midnight.
        if (isBottomOfGrid) {
          return (
            <span
              className="type-ui-sm pointer-events-none absolute right-0 bottom-0 pr-2 text-subtle tabular-nums"
              key={hour}
            >
              {hourLabel(hour)}
            </span>
          );
        }
        return (
          <div
            className="pointer-events-none absolute inset-x-0 flex items-start justify-end pr-2"
            key={hour}
            style={{ height: metrics.hourHeight, top: y }}
          >
            <span
              className={cn(
                "type-ui-sm leading-none text-subtle tabular-nums",
                isTopOfGrid ? "mt-1" : "-translate-y-1/2",
                isHiddenByNowLine && "opacity-0"
              )}
              data-under-now-line={isHiddenByNowLine || undefined}
            >
              {hourLabel(hour)}
            </span>
          </div>
        );
      })}

      {/* Drag handle sits on the middle-area side of each boundary so the
          horizontal line never slices through the "6 AM" / "10 PM" label. */}
      {!collapse.topCollapsed && (
        <div
          aria-label="Adjust top collapse boundary"
          className={cn(
            "absolute inset-x-0 z-10 cursor-ns-resize touch-none",
            "before:absolute before:inset-x-1 before:top-1/2 before:h-px",
            "before:-translate-y-1/2 before:bg-foreground/30 hover:before:bg-foreground/60"
          )}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.preventDefault();
            startBoundaryDrag("top", e.clientY);
          }}
          role="separator"
          style={{
            height: 6,
            top: mapHourToY(collapse.topHour, geometry) + 6,
          }}
          tabIndex={-1}
        />
      )}
      {!collapse.bottomCollapsed && (
        <div
          aria-label="Adjust bottom collapse boundary"
          className={cn(
            "absolute inset-x-0 z-10 cursor-ns-resize touch-none",
            "before:absolute before:inset-x-1 before:top-1/2 before:h-px",
            "before:-translate-y-1/2 before:bg-foreground/30 hover:before:bg-foreground/60"
          )}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.preventDefault();
            startBoundaryDrag("bottom", e.clientY);
          }}
          role="separator"
          style={{
            height: 6,
            top: mapHourToY(collapse.bottomHour, geometry) - 12,
          }}
          tabIndex={-1}
        />
      )}

      {collapse.bottomCollapsed ? (
        <button
          aria-label={`Expand ${hourLabel(collapse.bottomHour)} to ${hourLabel(0)}`}
          className={cn(
            "absolute inset-x-0 flex flex-col items-center justify-between",
            "cursor-pointer border-t border-border/60 py-1 text-foreground/70",
            hoveredBand === "bottom" && "bg-foreground/[0.04]"
          )}
          onClick={() => setBottomCollapsed(false)}
          onMouseEnter={() => setHoveredBand("bottom")}
          onMouseLeave={() => setHoveredBand(null)}
          style={{ height: geometry.bottomBandHeight, top: geometry.middleEnd }}
          type="button"
        >
          <span className="type-ui-sm">{hourLabel(collapse.bottomHour)}</span>
          <ChevronsDownUp aria-hidden className="h-3 w-3 text-subtle" strokeWidth={1.5} />
          <span className="type-ui-sm">{hourLabel(0)}</span>
        </button>
      ) : (
        <button
          aria-label={`Collapse ${hourLabel(collapse.bottomHour)} to ${hourLabel(0)}`}
          className="absolute inset-x-0 hover:bg-foreground/[0.04]"
          onClick={() => setBottomCollapsed(true)}
          style={{ height: geometry.bottomBandHeight, top: geometry.middleEnd }}
          type="button"
        />
      )}
    </div>
  );
}
