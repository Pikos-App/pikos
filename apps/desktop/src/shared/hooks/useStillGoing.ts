import { useEffect, useState } from "react";

/** How long work runs before it says it's still going, so a quick save never flashes the line. */
export const STILL_GOING_AFTER_MS = 5_000;

/** Whether work that started has been running long enough to say it's still going. */
export function useStillGoing(isWorking: boolean): boolean {
  const [stillGoing, setStillGoing] = useState(false);

  useEffect(() => {
    if (!isWorking) return;

    const timeoutId = setTimeout(() => setStillGoing(true), STILL_GOING_AFTER_MS);

    return () => {
      clearTimeout(timeoutId);
      setStillGoing(false);
    };
  }, [isWorking]);

  return isWorking && stillGoing;
}
