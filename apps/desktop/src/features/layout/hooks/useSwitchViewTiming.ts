import { useEffect, useRef } from "react";

import { waitEnded } from "@/shared/timings";

/** Ends the wait a view switch started, once the list on screen is the new view's. A list that has
 *  only just opened ends nothing: the switch may have been made long before, while it was closed. */
export function useSwitchViewTiming(viewId: string, isDrawn: boolean): void {
  const drawnViewRef = useRef(viewId);

  useEffect(() => {
    const isSwitched = isDrawn && drawnViewRef.current !== viewId;
    if (!isSwitched) return;

    drawnViewRef.current = viewId;
    waitEnded("switch view");
  }, [viewId, isDrawn]);
}
