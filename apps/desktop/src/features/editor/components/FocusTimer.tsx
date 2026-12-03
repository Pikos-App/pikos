// A focus stopwatch for the open page, in the page toolbar and the menu bar's Page menu.
// Deliberately quiet: a ghost "Focus" button at rest, a monospaced elapsed count and a stop button
// while running. No target, chime
// or persistence of a running session (see `useFocusTimer`). Stopping writes one `focus_sessions`
// row, which the Data panel's "Focus time" card sums.

import { Play, Square } from "lucide-react";
import { useEffect, useRef } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useUI } from "@/shared/context/UIContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { createLogger } from "@/shared/logger";
import { registerScreenMenu } from "@/shared/menu/screenMenu";
import { getPlatform } from "@/shared/platform";

import { formatElapsed, MIN_SESSION_S, useFocusTimer } from "../hooks/useFocusTimer";

const log = createLogger("FocusTimer");

/** Queued so a page switch's dim, from the old page's timer, can't land after the new page's light. */
let menuItemUpdate = Promise.resolve();

function setFocusMenuItem(enabled: boolean, running: boolean) {
  menuItemUpdate = menuItemUpdate
    .then(() => getPlatform().setFocusMenuItem({ enabled, running }))
    .catch((error: unknown) =>
      log.error("could not update the menu bar's focus timer item", error)
    );
}

export function FocusTimer({ pageId }: { pageId: string }) {
  const { storage } = useWorkspace();
  const { setFocusZen } = useUI();
  const { elapsedS, running, start, stop } = useFocusTimer(storage, pageId);

  // Leaving the page banks the running session the same way stopping does, and
  // this component is keyed per page, so unmount is the other end of a session.
  useEffect(() => () => setFocusZen(false), [setFocusZen]);

  function startFocus() {
    start();
    setFocusZen(true);
  }

  function stopFocus() {
    setFocusZen(false);
    void stop();
  }

  const toggleRef = useRef(running ? stopFocus : startFocus);
  useEffect(() => {
    toggleRef.current = running ? stopFocus : startFocus;
  });

  useEffect(() => registerScreenMenu("page_focus", () => toggleRef.current()), []);

  useEffect(() => setFocusMenuItem(true, running), [running]);
  useEffect(() => () => setFocusMenuItem(false, false), []);

  if (!running) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-label="Start focus timer"
            className="type-ui inline-flex h-[calc(1.75rem*var(--ui-text-scale,1))] shrink-0 items-center gap-1.5 rounded-md px-2 text-text-secondary transition-[background-color,color] duration-[var(--transition-fast)] hover:bg-surface-content-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onClick={startFocus}
            type="button"
          >
            <Play aria-hidden="true" size={13} />
            Focus
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">Start focus timer</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div className="inline-flex shrink-0 items-center gap-1 pl-2">
      {/* aria-live so a screen reader user gets the running total on stop and on
          the coarse changes in between, without every second being announced. */}
      <span
        aria-live="off"
        className="type-mono text-muted-foreground tabular-nums"
        data-testid="focus-elapsed"
      >
        {formatElapsed(elapsedS)}
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-label="Stop focus timer"
            className="inline-flex items-center rounded p-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onClick={stopFocus}
            type="button"
          >
            <Square aria-hidden="true" fill="currentColor" size={11} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {elapsedS < MIN_SESSION_S
            ? `Stop. Under ${MIN_SESSION_S}s won't be recorded`
            : "Stop and record this session"}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
