import type { OverflowPill as OverflowPillData, PageSummary } from "@pikos/core";
import { formatTimeRange, parseLocalISO, viewerEnd, viewerStart } from "@pikos/core";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import { useBlockHighlight } from "../hooks/useBlockHighlight";

interface OverflowPillProps {
  pill: OverflowPillData;
  pagesById: Map<string, PageSummary>;
  onOpen: (pageId: string) => void;
}

export function OverflowPill({ onOpen, pagesById, pill }: OverflowPillProps) {
  const items = pill.pageIds
    .map((id) => pagesById.get(id))
    .filter((p): p is PageSummary => p != null);
  const { highlightRef, isHighlighted } = useBlockHighlight(items);
  const hiddenCount = pill.pageIds.length;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          aria-label={`${hiddenCount} more ${hiddenCount === 1 ? "page" : "pages"}`}
          className={cn(
            "absolute z-30 flex items-center justify-center overflow-hidden select-none",
            "type-ui-sm border border-dashed border-border/60 bg-background px-1.5 pb-px leading-none whitespace-nowrap text-subtle",
            "transition-colors hover:border-border/80 hover:bg-accent hover:text-foreground",
            "focus-ring",
            isHighlighted && "animate-highlight-flash"
          )}
          data-cal-no-create
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          ref={highlightRef}
          style={{
            height: pill.height,
            left: `${pill.leftPct}%`,
            top: pill.top,
            width: `calc(${pill.widthPct}% - 2px)`,
          }}
        >
          +{pill.pageIds.length}
          {!pill.countOnly && " more"}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-1.5" side="bottom" sideOffset={4}>
        <div className="type-ui-sm px-2 py-1 text-subtle">{items.length} events hidden</div>
        <div className="flex flex-col">
          {items.map((p) => {
            // The cell placed these in the viewer's zone; the times listed under
            // it have to agree or the popover contradicts the grid behind it.
            const startIso = viewerStart(p);
            const endIso = viewerEnd(p);
            const start = startIso ? parseLocalISO(startIso) : null;
            const end = endIso ? parseLocalISO(endIso) : null;
            const time =
              start && end
                ? formatTimeRange(start, end)
                : start
                  ? formatTimeRange(start, start)
                  : "";
            return (
              <button
                className="flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-accent"
                key={p.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(p.id);
                }}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <span className="type-body-sm min-w-0 truncate font-medium! text-foreground">
                  {p.title || "Untitled"}
                </span>
                <span className="type-ui-sm shrink-0 text-subtle">{time}</span>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
