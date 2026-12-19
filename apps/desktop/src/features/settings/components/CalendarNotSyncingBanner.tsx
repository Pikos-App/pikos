import type { AccountNotSyncing } from "@pikos/core";
import { accountAddress, accountsNotSyncing } from "@pikos/core";
import { formatDistance } from "date-fns";
import { TriangleAlert, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { NOTICE_TONES } from "@/shared/components/noticeTones";
import { useNow } from "@/shared/hooks/useNow";

import { useCalendarSync } from "../hooks/useCalendarSync";
import { ReconnectAccountDialog } from "./ReconnectAccountDialog";

/** Over the editor and the calendar alike, since Settings was the only place that said a
 *  calendar had stopped syncing. Hiding it lasts until the app next opens, and covers only
 *  what it said then, so another account, or the same one failing another way, still shows. */
export function CalendarNotSyncingBanner() {
  const {
    accounts,
    busyAccountId,
    failedAccountIds,
    lastPassAt,
    reconnect,
    reconnectGoogle,
    resync,
  } = useCalendarSync();
  const now = useNow();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [reconnectingId, setReconnectingId] = useState<string | null>(null);

  const found = accountsNotSyncing(accounts, lastPassAt, now, failedAccountIds).filter(
    (f) => !hidden.has(hideKey(f))
  );
  const reconnecting = accounts.find((a) => a.id === reconnectingId);

  return (
    <>
      {found.length > 0 && (
        <div
          aria-label="Calendar not syncing"
          className={cn(
            "flex items-start gap-2 border-b border-border px-4 py-2 text-text-primary",
            NOTICE_TONES.warning.className
          )}
          role="region"
        >
          <ul className="flex min-w-0 flex-1 flex-col gap-1">
            {found.map((f) => (
              <li className="flex items-center gap-2" key={f.account.id}>
                <TriangleAlert
                  aria-hidden="true"
                  className={cn("shrink-0", NOTICE_TONES.warning.iconClassName)}
                  size={14}
                />
                <p className="type-ui-sm min-w-0 flex-1">{message(f, now)}</p>
                {f.reason === "reconnectNeeded" ? (
                  <Button onClick={() => setReconnectingId(f.account.id)}>Reconnect…</Button>
                ) : (
                  <Button
                    disabled={busyAccountId === f.account.id}
                    onClick={() => void resync(f.account.id)}
                  >
                    Try again
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <Button
            aria-label="Hide until Pikos opens again"
            onClick={() => setHidden(new Set([...hidden, ...found.map(hideKey)]))}
            size="icon-xs"
            variant="ghost"
          >
            <X />
          </Button>
        </div>
      )}
      {reconnecting && (
        <ReconnectAccountDialog
          account={reconnecting}
          onOpenChange={(open) => {
            if (!open) setReconnectingId(null);
          }}
          onReconnect={(password) => reconnect(reconnecting.id, password)}
          onReconnectGoogle={() => reconnectGoogle(reconnecting.id)}
          open
        />
      )}
    </>
  );
}

function hideKey(f: AccountNotSyncing): string {
  return `${f.account.id}:${f.reason}`;
}

function message(f: AccountNotSyncing, now: Date): string {
  const name = accountAddress(f.account);
  const since = f.lastSyncedAt
    ? ` Last synced ${formatDistance(new Date(f.lastSyncedAt), now, { addSuffix: true })}.`
    : "";
  const outOfDate = `its events and reminders may be out of date.${since}`;
  switch (f.reason) {
    case "reconnectNeeded":
      return `${name} needs you to sign in again, so ${outOfDate}`;
    case "failing":
      return `Syncing ${name} keeps failing, so ${outOfDate}`;
    case "unreachable":
      return `Pikos can't reach ${name}, so ${outOfDate}`;
  }
}
