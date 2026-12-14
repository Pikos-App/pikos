import type {
  AccountWithCalendars,
  CalendarSyncResult,
  NewCaldavConnection,
  StorageAdapter,
} from "@pikos/core";
import { getLocalTimezone, localToday } from "@pikos/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";

import { usePages } from "@/shared/context/PagesContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { createLogger } from "@/shared/logger";

import { calendarErrorMessage } from "../utils/calendarErrorMessage";

const log = createLogger("useCalendarSync");

// Last resync outcome keyed by sync_calendar ROW id (not the provider
// calendarId, which can repeat across two accounts). Sharpens the status dot
// beyond what the persisted read model (enabled + lastSyncedAt) can show.
type ResultMap = Record<string, CalendarSyncResult["status"]>;

function prune<T>(byRowId: Record<string, T>, rowIds: string[]): Record<string, T> {
  if (!rowIds.some((id) => id in byRowId)) return byRowId;
  const next = { ...byRowId };
  for (const id of rowIds) delete next[id];
  return next;
}

// Connect shows its own inline error in AddAccountDialog. Other actions (menu
// items, toggles) have no local error path, so a rejection would otherwise look
// like nothing happened — the hook catches it and exposes `error` for the panel.
function actionError(action: string, e: unknown, verb: string): string {
  log.warn(`${action} failed`, e);
  return calendarErrorMessage(e, verb);
}

/** The background pass's event payload, from the desktop's sync loop. */
interface PassSummary {
  failedAccountIds: string[];
}

/** The first sync of a calendar switched on while the panel is open: waiting for it, a pass done
 *  without it, or how many events it brought. */
export type CalendarArrival =
  | { state: "coming" }
  | { state: "notYet" }
  | { eventCount: number; state: "arrived" };

/** Keyed by `sync_calendar` row id. */
export type ArrivalMap = Record<string, CalendarArrival>;

export interface CalendarSyncState {
  accounts: AccountWithCalendars[];
  arrivals: ArrivalMap;
  lastPassAt: Date | null;
  /** The accounts the latest background pass reported a failure for. */
  failedAccountIds: ReadonlySet<string>;
  results: ResultMap;
  loading: boolean;
  busyAccountId: string | null;
  error: string | null;
  connect: (data: NewCaldavConnection) => Promise<void>;
  connectGoogle: () => Promise<void>;
  reconnect: (accountId: string, password: string) => Promise<void>;
  reconnectGoogle: (accountId: string) => Promise<void>;
  googleAvailable: boolean;
  disconnect: (accountId: string) => Promise<void>;
  toggleCalendar: (calendarRowId: string, enabled: boolean, color: string | null) => Promise<void>;
  recolorCalendar: (calendarRowId: string, color: string) => Promise<void>;
  resync: (accountId: string) => Promise<void>;
  refreshFromCalendar: (accountId: string) => Promise<void>;
}

export function useCalendarSync(): CalendarSyncState {
  const { reload, storage } = useWorkspace();
  const { patchFolderColor } = usePages();
  const [accounts, setAccounts] = useState<AccountWithCalendars[]>([]);
  const [lastPassAt, setLastPassAt] = useState<Date | null>(null);
  const [failedAccountIds, setFailedAccountIds] = useState<ReadonlySet<string>>(new Set());
  const [results, setResults] = useState<ResultMap>({});
  const [arrivals, setArrivals] = useState<ArrivalMap>({});
  const [loading, setLoading] = useState(true);
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [googleAvailable, setGoogleAvailable] = useState(false);

  useEffect(() => {
    if (!storage) return;
    let cancelled = false;
    storage
      .getSyncStatus()
      .then((next) => {
        if (cancelled) return;
        setAccounts(next);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(actionError("reading the sync accounts", e, "reading your calendar accounts"));
        setLoading(false);
      });
    storage
      .googleSyncAvailable()
      .then((next) => {
        if (!cancelled) setGoogleAvailable(next);
      })
      .catch((e: unknown) => {
        // Google stays unoffered, which is what a build without its client shows too.
        log.warn("asking whether Google sync is available failed", e);
      });
    return () => {
      cancelled = true;
    };
  }, [storage]);

  async function refresh() {
    if (!storage) return;
    setAccounts(await storage.getSyncStatus());
  }

  async function settleArrivals(current: AccountWithCalendars[]) {
    const isWaiting = Object.values(arrivals).some((a) => a.state !== "arrived");
    if (!storage || !isWaiting) return;

    const { folders } = await storage.countViews(getLocalTimezone(), localToday());
    const calendars = new Map(current.flatMap((a) => a.calendars).map((c) => [c.id, c]));
    setArrivals((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([rowId, arrival]): [string, CalendarArrival] => {
          if (arrival.state === "arrived") return [rowId, arrival];

          const calendar = calendars.get(rowId);
          if (!calendar?.lastSyncedAt) return [rowId, { state: "notYet" }];

          const eventCount = folders[calendar.folderId ?? ""] ?? 0;
          return [rowId, { eventCount, state: "arrived" }];
        })
      )
    );
  }

  // Set together, so nothing reads a new pass time against the accounts from before
  // it: after a sleep that would make every calendar look missed until the read lands.
  async function refreshAfterPass(pass: PassSummary) {
    if (!storage) return;
    const at = new Date();
    const next = await storage.getSyncStatus();
    setAccounts(next);
    setLastPassAt(at);
    setFailedAccountIds(new Set(pass.failedAccountIds));
    await settleArrivals(next);
  }

  // The dot and "synced N ago" read `lastSyncedAt`, which the backfill stamps after this hook's own
  // post-toggle read, so without this the row keeps a pre-sync snapshot.
  const refreshRef = useRef(refreshAfterPass);
  useEffect(() => {
    refreshRef.current = refreshAfterPass;
  });
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    listen<PassSummary>("calendar-sync:pass", (event) => {
      refreshRef.current(event.payload).catch((e: unknown) => {
        log.warn("reading the sync accounts after a pass failed", e);
      });
    })
      .then((un) => {
        if (cancelled) un();
        else unlisten = un;
      })
      .catch((e: unknown) => {
        // The panel stays on its last read until it's opened again.
        log.warn("listening for sync passes failed", e);
      });
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  async function connect(data: NewCaldavConnection) {
    if (!storage) return;
    setError(null);
    await storage.connectCaldavAccount(data);
    await refresh();
  }

  // Rejections propagate to AddAccountDialog, which owns the inline error for
  // both connect paths — same contract as `connect`.
  async function connectGoogle() {
    if (!storage) return;
    setError(null);
    await storage.connectGoogleAccount();
    await refresh();
  }

  // Both reconnect paths resync at once: the account has been out of the background pass since the flag
  // was set (`load_accounts` filters on it). Rejections propagate to the dialog, which owns the error.
  async function reconnect(accountId: string, password: string) {
    if (!storage) return;
    setError(null);
    await storage.reconnectCaldavAccount(accountId, password);
    await refresh();
    await resync(accountId);
  }

  async function reconnectGoogle(accountId: string) {
    if (!storage) return;
    setError(null);
    await storage.connectGoogleAccount();
    await refresh();
    await resync(accountId);
  }

  async function disconnect(accountId: string) {
    if (!storage) return;
    setError(null);
    const rowIds = accounts.find((a) => a.id === accountId)?.calendars.map((c) => c.id) ?? [];
    try {
      await storage.disconnectSyncAccount(accountId);
    } catch (e) {
      setError(actionError("disconnecting an account", e, "disconnecting the account"));
      return;
    }
    setResults((prev) => prune(prev, rowIds));
    setArrivals((prev) => prune(prev, rowIds));
    await refresh();
    // Sidebar folders/pages live in PagesContext, not this hook — reload so the
    // removed external folders disappear without a manual refresh.
    await reload();
  }

  // Clears any stale result for this calendar on toggle, so its dot falls back to
  // the derived (off/stale) state instead of showing a dead verdict from before.
  async function toggleCalendar(calendarRowId: string, enabled: boolean, color: string | null) {
    if (!storage) return;
    setError(null);
    try {
      await storage.toggleSyncCalendar(calendarRowId, enabled, color);
    } catch (e) {
      setError(actionError("toggling a calendar", e, "updating the calendar"));
      return;
    }
    setResults((prev) => prune(prev, [calendarRowId]));
    setArrivals((prev) =>
      enabled ? { ...prev, [calendarRowId]: { state: "coming" } } : prune(prev, [calendarRowId])
    );
    await refresh();
    await reload();
  }

  // An enabled calendar's folder already exists; a disabled one has none to repaint.
  async function recolorCalendar(calendarRowId: string, color: string) {
    if (!storage) return;
    setError(null);
    const folderId = accounts
      .flatMap((a) => a.calendars)
      .find((c) => c.id === calendarRowId)?.folderId;
    try {
      await storage.setSyncCalendarColor(calendarRowId, color);
    } catch (e) {
      setError(actionError("recolouring a calendar", e, "changing the calendar's colour"));
      return;
    }
    await refresh();
    if (folderId) patchFolderColor(folderId, color);
  }

  async function resync(accountId: string) {
    await poll(accountId, (s) => s.resyncSyncAccount(accountId));
  }

  async function refreshFromCalendar(accountId: string) {
    await poll(accountId, (s) => s.refreshSyncAccount(accountId));
  }

  async function poll(
    accountId: string,
    run: (s: StorageAdapter) => Promise<CalendarSyncResult[]>
  ) {
    if (!storage) return;
    setError(null);
    setBusyAccountId(accountId);
    try {
      const outcomes = await run(storage);
      const byCalendarId = new Map(
        accounts.find((a) => a.id === accountId)?.calendars.map((c) => [c.calendarId, c.id]) ?? []
      );
      setResults((prev) => {
        const next = { ...prev };
        for (const o of outcomes) {
          const rowId = byCalendarId.get(o.calendarId);
          if (rowId) next[rowId] = o.status;
        }
        return next;
      });
    } catch (e) {
      setError(actionError(`syncing account ${accountId}`, e, "syncing the account"));
    }

    // A resync that fails on one calendar has still written the calendars that synced.
    try {
      const next = await storage.getSyncStatus();
      setAccounts(next);
      await settleArrivals(next);
      await reload();
    } catch (e) {
      setError(
        actionError(
          `reading account ${accountId} after a sync`,
          e,
          "reading your calendar accounts"
        )
      );
    } finally {
      setBusyAccountId(null);
    }
  }

  return {
    accounts,
    arrivals,
    busyAccountId,
    connect,
    connectGoogle,
    disconnect,
    error,
    failedAccountIds,
    googleAvailable,
    lastPassAt,
    loading,
    recolorCalendar,
    reconnect,
    reconnectGoogle,
    refreshFromCalendar,
    results,
    resync,
    toggleCalendar,
  };
}
