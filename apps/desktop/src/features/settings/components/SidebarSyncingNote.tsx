import { useEffect, useState } from "react";

import { useICloudSync } from "../hooks/useICloudSync";

/** A fetch or send quicker than this shows nothing, so the routine ones every few seconds don't flicker. */
const SHOWN_AFTER_MS = 1000;

/** The transport's progress at the sidebar's foot while an iCloud fetch or send runs long; gone when it ends. */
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
    <p className="px-3 pb-1 text-xs text-muted-foreground empty:hidden" role="status">
      {shown ? state?.progress : ""}
    </p>
  );
}
