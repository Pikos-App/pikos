import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

import type { GhostContent } from "../hooks/useDragGhost";
import { BAR_EDGE_CLASSES, BLOCK_TIME_TEXT_CLASS, chipFolderStyle } from "../utils/calendarColors";
import { DROP_WHEN_CLASS } from "../utils/dropWhen";

export interface DragGhostOverlayProps {
  content: GhostContent;
  ghostRefCallback: (el: HTMLDivElement | null) => void;
  ghostTimeLabelRefCallback: (el: HTMLParagraphElement | null) => void;
  ghostWhenRefCallback: (el: HTMLSpanElement | null) => void;
}

/**
 * DOM for the ghost shared by timed-block drag and all-day chip drag. Position updates every
 * frame through ref-bound style writes (see useDragGhost).
 */
export function DragGhostOverlay({
  content,
  ghostRefCallback,
  ghostTimeLabelRefCallback,
  ghostWhenRefCallback,
}: DragGhostOverlayProps) {
  return (
    <div aria-hidden className="pointer-events-none absolute z-30" ref={ghostRefCallback}>
      <span className={DROP_WHEN_CLASS} data-drop-when ref={ghostWhenRefCallback} />
      <div
        className={cn(
          "h-full w-full overflow-hidden opacity-80",
          BAR_EDGE_CLASSES,
          content.isCompact
            ? "flex items-center gap-1 px-1.5"
            : "flex flex-col items-start px-1.5 py-0.5"
        )}
        style={chipFolderStyle(content.folderColor)}
      >
        {content.isCompact ? (
          <>
            <span
              className={cn(
                "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border",
                content.isDone ? "border-foreground/40 bg-foreground/10" : "border-current/30"
              )}
            >
              {content.isDone && <Check size={8} strokeWidth={2.5} />}
            </span>
            <span className="type-body-sm min-w-0 truncate font-semibold! text-(--event-ink)">
              {content.title || "Untitled"}
            </span>
          </>
        ) : (
          <>
            <div className="flex w-full min-w-0 items-center gap-1">
              <span
                className={cn(
                  "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border",
                  content.isDone ? "border-foreground/40 bg-foreground/10" : "border-current/30"
                )}
              >
                {content.isDone && <Check size={8} strokeWidth={2.5} />}
              </span>
              <p className="type-body-sm min-w-0 truncate font-semibold! text-(--event-ink)">
                {content.title || "Untitled"}
              </p>
            </div>
            {content.height >= 40 && (
              <p
                className={cn("type-ui-sm mt-0.5 truncate", BLOCK_TIME_TEXT_CLASS)}
                ref={ghostTimeLabelRefCallback}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
