import { TriangleAlert, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

import { ICLOUD_ACTION_LABELS, useICloudSync } from "../hooks/useICloudSync";

/** Over the editor and the calendar alike, since otherwise only Settings says iCloud sync has
 *  stopped. Hiding it lasts until the app next opens, and covers only the line it showed, so sync
 *  stopping another way still shows. */
export function ICloudNotSyncingBanner() {
  const { act, error, state } = useICloudSync();
  const [hiddenText, setHiddenText] = useState<string | null>(null);

  const isShown = state?.on === true && state.stopped && state.text !== hiddenText;
  if (!isShown) return null;

  const action = state.action === "none" ? null : ICLOUD_ACTION_LABELS[state.action];

  return (
    <div
      aria-label="iCloud not syncing"
      className="flex items-start gap-2 border-b border-border bg-amber-500/10 px-4 py-2 text-amber-600/90 dark:text-amber-400/90"
      role="region"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <TriangleAlert aria-hidden="true" className="shrink-0" size={14} />
          <p className="type-ui-sm min-w-0 flex-1">Pikos isn't syncing with iCloud. {state.text}</p>
          {action && (
            <Button onClick={() => void act()} size="xs" variant="outline">
              {action}
            </Button>
          )}
        </div>
        {error && <p className="type-ui-sm text-destructive">{error}</p>}
      </div>
      <Button
        aria-label="Hide until Pikos opens again"
        onClick={() => setHiddenText(state.text)}
        size="icon-xs"
        variant="ghost"
      >
        <X />
      </Button>
    </div>
  );
}
