import type { AccountWithCalendars } from "@pikos/core";
import { CalendarSync } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Notice } from "@/shared/components/Notice";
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

  const arrivedLine =
    arrived &&
    (eventCount === 0
      ? `${arrived} synced, with no events to bring in`
      : `${eventCount} ${eventCount === 1 ? "event" : "events"} came in from ${arrived}`);
  const notYetLine = notYet && `Nothing from ${notYet} yet. Pikos keeps trying.`;
  const comingLine = coming && `Events from ${coming} are on their way…`;
  const [title, ...rest] = [arrivedLine, notYetLine, comingLine].filter(
    (line): line is string => !!line
  );
  if (!title) return null;

  return (
    <Notice
      actions={
        eventCount > 0 && (
          <Button onClick={toThisWeek} variant="primary">
            See your week
          </Button>
        )
      }
      icon={CalendarSync}
      title={title}
      tone="info"
    >
      {rest.length > 0 && rest.map((line) => <p key={line}>{line}</p>)}
    </Notice>
  );
}
