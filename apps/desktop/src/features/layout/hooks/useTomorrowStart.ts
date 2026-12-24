import type { TomorrowStart } from "@pikos/core";
import { formatDateOnly, getLocalTimezone, parseLocalISO, viewerStart } from "@pikos/core";
import { addDays } from "date-fns";
import { useEffect, useState } from "react";

import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { createLogger } from "@/shared/logger";

const log = createLogger("useTomorrowStart");

/**
 * Tomorrow's first open page and how many it holds, read as Upcoming lists tomorrow. Read again
 * when `finished` changes, since the tick that finished the day can be the one that moved a
 * repeating page onto tomorrow. Null until read, and when tomorrow is empty.
 */
export function useTomorrowStart(today: string, finished: number): TomorrowStart | null {
  const { storage } = useWorkspace();
  const [tomorrow, setTomorrow] = useState<TomorrowStart | null>(null);

  useEffect(() => {
    if (!storage) return;

    let isCurrent = true;
    const from = formatDateOnly(addDays(parseLocalISO(today), 1));
    const until = formatDateOnly(addDays(parseLocalISO(today), 2));
    const key = {
      dates: { from, until },
      scope: { kind: "everywhere" as const },
      sort: "date" as const,
      zone: getLocalTimezone(),
    };
    storage
      .listView(key, null, 1)
      .then(({ rows, total }) => {
        const first = rows[0];
        const start = first && viewerStart(first);
        if (!isCurrent) return;
        setTomorrow(
          first && start ? { start, title: first.title, total: total ?? rows.length } : null
        );
      })
      .catch((e: unknown) => {
        // The day's own line still shows; only the look ahead is missing.
        log.warn("reading tomorrow's pages failed", e);
      });

    return () => {
      isCurrent = false;
    };
  }, [storage, today, finished]);

  return tomorrow;
}
