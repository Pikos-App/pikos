import type { PageSummary } from "@pikos/core";

import { cn } from "@/lib/utils";

import { useBlockHighlight } from "../hooks/useBlockHighlight";

interface MonthOverflowButtonProps {
  onOpen: () => void;
  pages: PageSummary[];
}

export function MonthOverflowButton({ onOpen, pages }: MonthOverflowButtonProps) {
  const { highlightRef, isHighlighted } = useBlockHighlight(pages);

  return (
    <button
      className={cn(
        "type-ui-sm relative shrink-0 truncate rounded-sm px-1 text-left text-subtle focus-ring transition-colors hover:bg-accent hover:text-foreground",
        isHighlighted && "animate-highlight-flash"
      )}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      ref={highlightRef}
    >
      +{pages.length} more
    </button>
  );
}
