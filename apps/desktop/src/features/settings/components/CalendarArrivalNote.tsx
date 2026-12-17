import type { AccountWithCalendars } from "@pikos/core";

import { Button } from "@/components/ui/button";
import { useLeaveSettings } from "@/shared/hooks/useLeaveSettings";

import type { ArrivalMap, CalendarArrival } from "../hooks/useCalendarSync";

function joinNames(names: string[]): string {
  const rest = names.slice(0, -1).join(", ");
  const last = names.slice(-1).join("");

  return rest ? `${rest} and ${last}` : last;
}

/** What the calendars just switched on have brought in. An account that needs reconnecting says so
 *  on its own card, so its calendars are left out. */
export function CalendarArrivalNote({
  accounts,
  arrivals,
}: {
  accounts: AccountWithCalendars[];
  arrivals: ArrivalMap;
}) {
  const { toThisWeek } = useLeaveSettings();
  const calendars = accounts.filter((a) => !a.reconnectNeeded).flatMap((a) => a.calendars);

  function namesOf(state: CalendarArrival["state"]): string | null {
    const names = calendars
      .filter((c) => arrivals[c.id]?.state === state)
      .map((c) => c.displayName);
    return names.length > 0 ? joinNames(names) : null;
  }

  const coming = namesOf("coming");
  const notYet = namesOf("notYet");
  const arrived = namesOf("arrived");
  const eventCount = calendars.reduce((sum, { id }) => {
    const arrival = arrivals[id];
    return arrival?.state === "arrived" ? sum + arrival.eventCount : sum;
  }, 0);

  if (!coming && !notYet && !arrived) return null;

  return (
    <div
      className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/30 px-4 py-3"
      role="status"
    >
      <div className="min-w-0 space-y-0.5 text-sm">
        {notYet && <p>Nothing from {notYet} yet. Pikos keeps trying.</p>}
        {arrived && (
          <p>
            {eventCount === 0
              ? `${arrived} synced, with no events to bring in`
              : `${eventCount} ${eventCount === 1 ? "event" : "events"} came in from ${arrived}`}
          </p>
        )}
        {coming && <p className="text-muted-foreground">Events from {coming} are on their way…</p>}
      </div>
      {eventCount > 0 && (
        <Button className="shrink-0" onClick={toThisWeek} variant="primary">
          See your week
        </Button>
      )}
    </div>
  );
}
