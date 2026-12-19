import { CalendarRange, CalendarSync, FilePlus, Inbox, Sun } from "lucide-react";

import { EmptyState } from "@/shared/components/EmptyState";
import { Keycap } from "@/shared/components/Keycap";

import { FirstPageInvitation } from "./FirstPageInvitation";

interface PageListEmptyStateProps {
  activeViewId: string;
  /** Centres the message in the list's whole view, level with the empty page's beside it, rather
   *  than under the list's title: the height left under the title, and the title's own. */
  centredIn?: { height: number; titleHeight: number };
  invitesFirstPage: boolean;
  /** A page dated today has been finished, so an empty Today is a day that's done. */
  isDayDone: boolean;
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
  invitesFirstPage,
  isDayDone,
  isExternalCalendar,
}: PageListEmptyStateProps) {
  if (activeViewId === "today" && invitesFirstPage) return <FirstPageInvitation />;

  const message = (
    <EmptyMessage
      activeViewId={activeViewId}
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
  isDayDone,
  isExternalCalendar,
}: {
  activeViewId: string;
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
  if (activeViewId === "today") {
    return (
      <EmptyState
        icon={Sun}
        iconTurnsIn
        message={isDayDone ? "All done for today" : "Nothing scheduled for today"}
      >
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
  if (activeViewId === "inbox") {
    return (
      <EmptyState icon={Inbox} message="Nothing here yet">
        <p>Pages you haven&apos;t filed or dated wait here.</p>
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
