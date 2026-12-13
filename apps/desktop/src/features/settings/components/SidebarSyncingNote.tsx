import { useEffect, useState } from "react";

import { useICloudSync } from "../hooks/useICloudSync";

/** A fetch or send quicker than this shows nothing, so the routine ones every few seconds don't flicker. */
const SHOWN_AFTER_MS = 1000;

/**
 * What the transport says while a big iCloud fetch or send, or a catch-up after time away, runs
 * long; gone when it ends. It says nothing of an everyday sync, so that shows nothing. It sits over the
 * right end of the sidebar's Settings row, which holds the row's height, so the folder list above
 * never moves when it comes and goes. The caller positions it.
 */
export function SidebarSyncingNote() {
  const { state } = useICloudSync();
  const isSyncing = state?.on === true && state.syncing;
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!isSyncing) return;

    const timer = setTimeout(() => setShown(true), SHOWN_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setShown(false);
    };
  }, [isSyncing]);

  return (
    <p
      className="pointer-events-none absolute top-1/2 right-2 max-w-[55%] -translate-y-1/2 truncate text-xs text-muted-foreground empty:hidden"
      role="status"
    >
      {shown ? state?.progress : ""}
    </p>
  );
}
