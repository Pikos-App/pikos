import type { OverflowPill as OverflowPillData } from "@pikos/core";
import { formatTimeRange } from "@pikos/core";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import { useBlockHighlight } from "../hooks/useBlockHighlight";

interface OverflowPillProps {
  pill: OverflowPillData;
  onOpen: (pageId: string) => void;
}

/** What a pill and its list call their pages: "3 more at 9am", or "3 more" for a collapsed band. */
function moreLabel(pill: OverflowPillData): string {
  const count = pill.blocks.length;
  return pill.when ? `${count} more ${pill.when}` : `${count} more`;
}

export function OverflowPill({ onOpen, pill }: OverflowPillProps) {
  const pages = pill.blocks.map((b) => b.page);
  const { highlightRef, isHighlighted } = useBlockHighlight(pages);
  const count = pill.blocks.length;
  const titles = pages.map((p) => p.title || "Untitled").join(", ");
  const noun = count === 1 ? "page" : "pages";
  const spokenWhen = pill.when ? ` ${pill.when}` : "";

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          aria-label={`${count} more ${noun}${spokenWhen}: ${titles}`}
          className={cn(
            "absolute z-30 flex items-center justify-center overflow-hidden select-none",
            "type-ui-sm border border-dashed border-border/60 bg-background px-1 pb-px leading-none whitespace-nowrap text-subtle tabular-nums",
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
            width: `${pill.widthPct}%`,
          }}
        >
          +{count}
          {!pill.countOnly && ` ${pill.when ?? "more"}`}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-1.5" side="bottom" sideOffset={4}>
        <div className="type-ui-sm px-2 py-1 text-subtle">{moreLabel(pill)}</div>
        <div className="flex flex-col">
          {pill.blocks.map(({ endDate, page, startDate }, i) => (
            <button
              className="flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-accent"
              key={`${page.id}:${i}`}
              onClick={(e) => {
                e.stopPropagation();
                onOpen(page.id);
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <span className="type-body-sm min-w-0 truncate font-medium! text-foreground">
                {page.title || "Untitled"}
              </span>
              <span className="type-ui-sm shrink-0 text-subtle">
                {formatTimeRange(startDate, endDate)}
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
