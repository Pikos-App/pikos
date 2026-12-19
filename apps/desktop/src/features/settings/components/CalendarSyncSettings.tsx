import { CalendarClock, CircleAlert, Plus } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/shared/components/EmptyState";
import {
  SettingsCard,
  SettingsGroup,
  SettingsRowStatus,
  SettingsView,
} from "@/shared/components/SettingsGroup";

import { useCalendarSync } from "../hooks/useCalendarSync";
import { AddAccountDialog } from "./AddAccountDialog";
import { CalendarArrivalNote } from "./CalendarArrivalNote";
import { SyncAccountCard } from "./SyncAccountCard";

export function CalendarSyncSettings() {
  const {
    accounts,
    arrivals,
    busyAccountId,
    connect,
    connectGoogle,
    disconnect,
    error,
    googleAvailable,
    loading,
    recolorCalendar,
    reconnect,
    reconnectGoogle,
    refreshFromCalendar,
    results,
    resync,
    toggleCalendar,
  } = useCalendarSync();
  const [addOpen, setAddOpen] = useState(false);

  return (
    <SettingsView
      intro={
        __PIKOS_ICLOUD_SYNC__
          ? "See your real calendar inside Pikos. Pikos only reads your events in. Your pages stay on this device unless you turn on iCloud sync."
          : "See your real calendar inside Pikos. Pikos only reads your events in. Your pages stay on this device."
      }
      title="Calendar accounts"
    >
      <CalendarArrivalNote accounts={accounts} arrivals={arrivals} />

      <SettingsGroup
        footer={
          <Button onClick={() => setAddOpen(true)} variant="raised">
            <Plus className="size-3.5 text-text-secondary" />
            Add account…
          </Button>
        }
      >
        {!loading && accounts.length === 0 && (
          <SettingsCard>
            <EmptyState icon={CalendarClock} message="No accounts connected yet">
              <p>Add one to start syncing a calendar.</p>
            </EmptyState>
          </SettingsCard>
        )}

        {accounts.map((account) => (
          <SyncAccountCard
            account={account}
            busy={busyAccountId === account.id}
            key={account.id}
            onDisconnect={() => disconnect(account.id)}
            onRecolorCalendar={(id, color) => void recolorCalendar(id, color)}
            onReconnect={(password) => reconnect(account.id, password)}
            onReconnectGoogle={() => reconnectGoogle(account.id)}
            onRefresh={() => void refreshFromCalendar(account.id)}
            onResync={() => void resync(account.id)}
            onToggleCalendar={(id, enabled, color) => void toggleCalendar(id, enabled, color)}
            results={results}
          />
        ))}

        {error && (
          <SettingsRowStatus icon={<CircleAlert className="size-3.5" />} role="alert">
            {error}
          </SettingsRowStatus>
        )}
      </SettingsGroup>

      <AddAccountDialog
        googleAvailable={googleAvailable}
        onConnect={connect}
        onConnectGoogle={connectGoogle}
        onOpenChange={setAddOpen}
        open={addOpen}
      />
    </SettingsView>
  );
}
