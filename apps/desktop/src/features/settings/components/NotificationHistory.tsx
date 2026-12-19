// "Recent reminders": the notification log read back, over the same 30-day window the dedup ledger
// keeps. It shows what fired, when, for which page, whether it was clicked through, and the reminders
// quiet hours silenced. Presentational: it takes rows and hands clicks out, so it is testable without a
// workspace, scheduler or clock.

import type { NotificationHistoryEntry } from "@pikos/core";
import { Bell, BellOff, CalendarClock } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/shared/components/EmptyState";
import { SettingsRow } from "@/shared/components/SettingsGroup";

import { describeEntry, formatFiredAt } from "./notificationHistoryFormat";

function wasNotShown(kind: string): boolean {
  return kind === "suppressed" || kind === "refused";
}

function entryIcon(kind: string) {
  if (wasNotShown(kind)) return BellOff;
  if (kind === "overdue") return CalendarClock;
  return Bell;
}

/** The page a row is about. A row outlives its page, so a missing title is a
 *  real state and says so rather than rendering an empty line. */
function entryTitle(entry: NotificationHistoryEntry): string {
  if (entry.kind === "overdue") return "Today's schedule";
  if (entry.pageTitle != null && entry.pageTitle !== "") return entry.pageTitle;
  return entry.pageId != null ? "Deleted page" : "Pikos";
}

export interface NotificationHistoryProps {
  entries: NotificationHistoryEntry[];
  /** Open a page from a row. Rows with no page (the daily summary, a deleted
   *  page) render as plain text instead of a button. */
  onOpenPage: (pageId: string) => void;
  onOpenNotificationSettings: () => void;
}

export function NotificationHistory({
  entries,
  onOpenNotificationSettings,
  onOpenPage,
}: NotificationHistoryProps) {
  if (entries.length === 0) {
    return (
      <EmptyState icon={Bell} message="Nothing yet">
        <p>Reminders you receive, and any quiet hours silences, show up here for 30 days.</p>
      </EmptyState>
    );
  }

  return (
    <ul>
      {entries.map((entry) => {
        const Icon = entryIcon(entry.kind);
        const openable = entry.pageId != null && entry.pageTitle != null;
        const title = entryTitle(entry);
        return (
          <li key={entry.id}>
            <SettingsRow
              description={
                <>
                  <span>{describeEntry(entry)}</span>
                  {entry.kind === "refused" && (
                    <Button
                      className="ml-[6px]"
                      onClick={onOpenNotificationSettings}
                      variant="link"
                    >
                      Open System Settings
                    </Button>
                  )}
                </>
              }
              label={
                openable ? (
                  <button
                    className="block max-w-full truncate rounded-sm text-left focus-ring hover:underline"
                    onClick={() => onOpenPage(entry.pageId!)}
                  >
                    {title}
                  </button>
                ) : (
                  <span className="block truncate">{title}</span>
                )
              }
              labelClassName={cn(!openable && "text-text-secondary")}
              leading={
                <span className="grid w-[16px] shrink-0 place-items-center">
                  <Icon
                    className={cn(
                      "size-3.5",
                      wasNotShown(entry.kind) ? "text-text-tertiary" : "text-text-secondary"
                    )}
                  />
                </span>
              }
            >
              <span className="text-sm text-text-tertiary tabular-nums">
                {formatFiredAt(entry.firedAt)}
              </span>
            </SettingsRow>
          </li>
        );
      })}
    </ul>
  );
}
