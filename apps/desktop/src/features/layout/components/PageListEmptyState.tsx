import { finishedDayLines, localToday } from "@pikos/core";
import { CalendarRange, CalendarSync, FilePlus, Inbox, Sun } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/shared/components/EmptyState";
import { Keycap } from "@/shared/components/Keycap";
import { useUI } from "@/shared/context/UIContext";

import { useTomorrowStart } from "../hooks/useTomorrowStart";
import { FirstPageInvitation } from "./FirstPageInvitation";

interface PageListEmptyStateProps {
  activeViewId: string;
  /** Centres the message in the list's whole view, level with the empty page's beside it, rather
   *  than under the list's title: the height left under the title, and the title's own. */
  centredIn?: { height: number; titleHeight: number };
  invitesFirstPage: boolean;
  /** A page dated today has been finished, so an empty Today is a day that's done. */
  isDayDone: boolean;
  /** How many pages were finished today, which a done day sums up. */
  finishedToday: number;
  /** The Inbox has held a page, so an empty one has been cleared rather than never used. */
  inboxHasHeld: boolean;
  isExternalCalendar?: boolean;
}

function CmdNHint() {
  return (
    <p>
      Press <Keycap combo="Mod+N" /> to create a new page.
    </p>
  );
}

export function PageListEmptyState({
  activeViewId,
  centredIn,
  finishedToday,
  inboxHasHeld,
  invitesFirstPage,
  isDayDone,
  isExternalCalendar,
}: PageListEmptyStateProps) {
  if (activeViewId === "today" && invitesFirstPage) return <FirstPageInvitation />;

  const message = (
    <EmptyMessage
      activeViewId={activeViewId}
      finishedToday={finishedToday}
      inboxHasHeld={inboxHasHeld}
      isDayDone={isDayDone}
      isExternalCalendar={isExternalCalendar ?? false}
    />
  );
  if (!centredIn) return message;

  return (
    <div
      className="flex flex-col justify-center"
      style={{ minHeight: centredIn.height, paddingBottom: centredIn.titleHeight }}
    >
      {message}
    </div>
  );
}

function EmptyMessage({
  activeViewId,
  finishedToday,
  inboxHasHeld,
  isDayDone,
  isExternalCalendar,
}: {
  activeViewId: string;
  finishedToday: number;
  inboxHasHeld: boolean;
  isDayDone: boolean;
  isExternalCalendar: boolean;
}) {
  // Synced folders are read-only mirrors — no new-page affordance, and "empty"
  // means nothing has synced into the visible range yet, not "go create one".
  if (isExternalCalendar) {
    return (
      <EmptyState icon={CalendarSync} message="No synced events here yet">
        <p>Events from this calendar will appear automatically.</p>
      </EmptyState>
    );
  }
  if (activeViewId === "today" && isDayDone) {
    return (
      <EmptyState icon={Sun} iconTurnsIn message="All done for today">
        <FinishedDay finished={finishedToday} />
      </EmptyState>
    );
  }
  if (activeViewId === "today") {
    return (
      <EmptyState icon={Sun} iconTurnsIn message="Nothing scheduled for today">
        <CmdNHint />
      </EmptyState>
    );
  }
  if (activeViewId === "upcoming") {
    return (
      <EmptyState icon={CalendarRange} message="Nothing scheduled in the next 7 days">
        <CmdNHint />
      </EmptyState>
    );
  }
  if (activeViewId === "inbox" && inboxHasHeld) {
    return (
      <EmptyState icon={Inbox} message="Inbox clear">
        <p>Everything’s filed or dated.</p>
      </EmptyState>
    );
  }
  if (activeViewId === "inbox") {
    return (
      <EmptyState icon={Inbox} message="Nothing here yet">
        <p>Pages you haven’t filed or dated wait here.</p>
        <CmdNHint />
      </EmptyState>
    );
  }
  return (
    <EmptyState icon={FilePlus} message="No pages in this folder">
      <CmdNHint />
    </EmptyState>
  );
}

/** What a done day added up to, and what tomorrow starts with, which "See tomorrow" opens. */
function FinishedDay({ finished }: { finished: number }) {
  const { setActiveViewId } = useUI();
  const tomorrow = useTomorrowStart(localToday(), finished);
  const lines = finishedDayLines(finished, tomorrow);

  return (
    <>
      <p>{lines.finished}</p>
      {lines.tomorrow && (
        <p className="max-w-[calc(320px*var(--ui-text-scale,1))] text-balance">
          {lines.tomorrow}{" "}
          <Button onClick={() => setActiveViewId("upcoming")} variant="link">
            See tomorrow
          </Button>
        </p>
      )}
    </>
  );
}
