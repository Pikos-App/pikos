import type { PageSummary } from "@pikos/core";
import { useEffect, useRef } from "react";

import { useUI } from "@/shared/context/UIContext";

/**
 * Whether the calendar is pointing at one of the pages this control stands for, scrolling it into
 * view when it is. A repeating page's later dates share its id and stay unmarked.
 */
export function useBlockHighlight(pages: PageSummary[], { reveals = true } = {}) {
  const { highlightedPageId } = useUI();
  const highlightRef = useRef<HTMLButtonElement>(null);
  const isHighlighted = pages.some(
    (page) => page.id === highlightedPageId && !("originalDate" in page)
  );

  useEffect(() => {
    if (isHighlighted && reveals) highlightRef.current?.scrollIntoView({ block: "nearest" });
  }, [isHighlighted, reveals]);

  return { highlightRef, isHighlighted };
}
