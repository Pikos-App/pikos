import type { AccountWithCalendars, CalendarSyncResult } from "@pikos/core";
import {
  accountAddress,
  accountConnectionState,
  accountProviderLabel,
  defaultColorForProvider,
} from "@pikos/core";
import { formatDistance } from "date-fns";
import {
  CalendarDays,
  CalendarSync,
  KeyRound,
  MoreHorizontal,
  RefreshCw,
  Server,
  Unplug,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SettingsCard, SettingsRow } from "@/shared/components/SettingsGroup";
import { useNow } from "@/shared/hooks/useNow";
import { useStillGoing } from "@/shared/hooks/useStillGoing";

import { ReconnectAccountDialog } from "./ReconnectAccountDialog";
import { SyncCalendarRow } from "./SyncCalendarRow";
interface SyncAccountCardProps {
  account: AccountWithCalendars;
  results: Record<string, CalendarSyncResult["status"]>;
  busy: boolean;
  onResync: () => void;
  onRefresh: () => void;
  onDisconnect: () => Promise<void>;
  onReconnect: (password: string) => Promise<void>;
  onReconnectGoogle: () => Promise<void>;
  onToggleCalendar: (calendarId: string, enabled: boolean, color: string | null) => void;
  onRecolorCalendar: (calendarId: string, color: string) => void;
}

export function SyncAccountCard({
  account,
  busy,
  onDisconnect,
  onRecolorCalendar,
  onReconnect,
  onReconnectGoogle,
  onRefresh,
  onResync,
  onToggleCalendar,
  results,
}: SyncAccountCardProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [refreshConfirmOpen, setRefreshConfirmOpen] = useState(false);
  const [reconnectOpen, setReconnectOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const stillSyncing = useStillGoing(busy);
  const connection = accountConnectionState(
    account.calendars.map((c) => results[c.id]),
    account.reconnectNeeded
  );
  const everyCalendarOff =
    account.calendars.length > 0 && account.calendars.every((c) => !c.enabled);
  const ProviderIcon = account.provider === "google" ? CalendarDays : Server;
  const now = useNow();
  const syncTimes = account.calendars
    .flatMap((c) => (c.enabled && c.lastSyncedAt ? [c.lastSyncedAt] : []))
    .sort();
  const lastSyncedAt = syncTimes[syncTimes.length - 1];
  const connectedText = lastSyncedAt
    ? `Synced ${formatDistance(new Date(lastSyncedAt), now, { addSuffix: true })}`
    : "Connected";

  return (
    <SettingsCard>
      <SettingsRow
        className="gap-[12px] pt-[10px] pb-[8px]"
        description={
          busy ? (
            <span className="flex items-center gap-[6px]">
              <RefreshCw className="size-3.5 animate-spin" />
              {accountProviderLabel(account)} · {stillSyncing ? "Still syncing…" : "Syncing…"}
            </span>
          ) : connection === "reconnectNeeded" ? (
            <span className="text-overdue">
              {accountProviderLabel(account)} · Reconnect needed ·{" "}
              <Button onClick={() => setReconnectOpen(true)} variant="link">
                Reconnect…
              </Button>
            </span>
          ) : (
            `${accountProviderLabel(account)} · ${connectedText}`
          )
        }
        label={<span className="block truncate">{accountAddress(account)}</span>}
        leading={
          <span className="grid w-[16px] shrink-0 place-items-center text-text-secondary">
            <ProviderIcon className="size-4" />
          </span>
        }
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label={`Account actions for ${accountAddress(account)}`}
              size="icon"
              variant="ghost"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={busy} onSelect={onResync}>
              <RefreshCw className="size-3.5" />
              Sync now
            </DropdownMenuItem>
            <DropdownMenuItem disabled={busy} onSelect={() => setRefreshConfirmOpen(true)}>
              <CalendarSync className="size-3.5" />
              Refresh from calendar…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setReconnectOpen(true)}>
              <KeyRound className="size-3.5" />
              Reconnect…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onSelect={() => setConfirmOpen(true)}
            >
              <Unplug className="size-3.5" />
              Disconnect
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SettingsRow>

      {everyCalendarOff && (
        <p className="px-[calc(16px*var(--ui-text-scale,1))] pb-[6px] text-sm text-text-tertiary">
          Every calendar here is off. Turn one on to bring its events into Pikos.
        </p>
      )}
      {account.calendars.length === 0 ? (
        <p className="px-[calc(16px*var(--ui-text-scale,1))] pt-[4px] pb-[10px] text-base text-text-tertiary">
          No calendars found
        </p>
      ) : (
        account.calendars.map((cal) => (
          <SyncCalendarRow
            calendar={cal}
            key={cal.id}
            lastResult={results[cal.id]}
            onRecolor={(color) => onRecolorCalendar(cal.id, color)}
            onToggle={(enabled) =>
              onToggleCalendar(
                cal.id,
                enabled,
                enabled ? (cal.color ?? defaultColorForProvider(account.provider)) : cal.color
              )
            }
          />
        ))
      )}

      <ReconnectAccountDialog
        account={account}
        onOpenChange={setReconnectOpen}
        onReconnect={onReconnect}
        onReconnectGoogle={onReconnectGoogle}
        open={reconnectOpen}
      />

      <ConfirmDialog
        action={{
          label: "Refresh",
          onSelect: () => {
            setRefreshConfirmOpen(false);
            onRefresh();
          },
        }}
        description="Pikos reads every event from the calendar again. Use it when something looks out of date."
        onOpenChange={setRefreshConfirmOpen}
        open={refreshConfirmOpen}
        title={`Refresh ${account.displayName} from its calendar?`}
      />

      <ConfirmDialog
        action={{
          label: "Disconnect",
          onSelect: () => {
            setDisconnecting(true);
            void onDisconnect()
              .then(() => setConfirmOpen(false))
              .finally(() => setDisconnecting(false));
          },
        }}
        busy={disconnecting}
        description="Synced calendars will stop updating. Events you’ve edited or completed are kept; untouched synced events are removed."
        onOpenChange={setConfirmOpen}
        open={confirmOpen}
        title={`Disconnect ${account.displayName}?`}
      />
    </SettingsCard>
  );
}
