import { CalendarRange, CalendarSync, FilePlus, Inbox, Sun } from "lucide-react";

import { EmptyState } from "@/shared/components/EmptyState";
import { MOD_KEY_LABEL } from "@/shared/constants/platform";

import { FirstPageInvitation } from "./FirstPageInvitation";

interface PageListEmptyStateProps {
  activeViewId: string;
  invitesFirstPage: boolean;
  /** A page dated today has been finished, so an empty Today is a day that's done. */
  isDayDone: boolean;
  isExternalCalendar?: boolean;
}

function CmdNHint() {
  return (
    <p className="type-ui-sm mt-1 text-subtle">
      Press{" "}
      <kbd className="rounded border border-border px-1 py-0.5 text-3xs">{MOD_KEY_LABEL}N</kbd> to
      create a new page
    </p>
  );
}

export function PageListEmptyState({
  activeViewId,
  invitesFirstPage,
  isDayDone,
  isExternalCalendar,
}: PageListEmptyStateProps) {
  // Synced folders are read-only mirrors — no new-page affordance, and "empty"
  // means nothing has synced into the visible range yet, not "go create one".
  if (isExternalCalendar) {
    return (
      <EmptyState icon={CalendarSync} message="No synced events here yet">
        <p className="type-ui-sm mt-1 text-subtle">
          Events from this calendar will appear automatically.
        </p>
      </EmptyState>
    );
  }
  if (activeViewId === "today") {
    if (invitesFirstPage) return <FirstPageInvitation />;

    return (
      <EmptyState
        icon={Sun}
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
        <p className="type-ui-sm mt-1 text-subtle">
          Pages you haven&apos;t filed or dated wait here.
        </p>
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
