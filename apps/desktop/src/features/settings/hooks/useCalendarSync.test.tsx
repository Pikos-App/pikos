import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type PassHandler = (event: { payload: { failedAccountIds: string[] } }) => void;
const passHandlers: PassHandler[] = [];
vi.mock("@tauri-apps/api/event", () => ({
  listen: (event: string, handler: PassHandler) => {
    if (event === "calendar-sync:pass") passHandlers.push(handler);
    return Promise.resolve(() => {});
  },
}));

import { StorageError } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";

import { usePages } from "@/shared/context/PagesContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { renderHookWithProviders } from "@/test/renderWithProviders";

import { useCalendarSync } from "./useCalendarSync";

const CONN = {
  baseUrl: "https://caldav.example.com",
  displayName: "me@example.com · caldav.example.com",
  password: "app-pw",
  username: "me@example.com",
};

function setup() {
  return renderHookWithProviders(() => useCalendarSync());
}

async function ready(hook: ReturnType<typeof setup>) {
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
}

// Pairs the hook with the workspace, for the tests that need to reach the adapter
// the hook is calling — to spy on it, or to reject from it.
function setupWithWorkspace() {
  return renderHookWithProviders(() => ({
    sync: useCalendarSync(),
    ws: useWorkspace(),
  }));
}

async function connectedAccount(hook: ReturnType<typeof setupWithWorkspace>) {
  await waitFor(() => expect(hook.result.current.sync.loading).toBe(false));
  await act(async () => {
    await hook.result.current.sync.connect(CONN);
  });
  return hook.result.current.sync.accounts[0]!;
}

beforeEach(() => {
  localStorage.clear();
  passHandlers.length = 0;
});

describe("useCalendarSync", () => {
  it("starts empty once the workspace is ready", async () => {
    const hook = setup();
    await ready(hook);
    expect(hook.result.current.accounts).toEqual([]);
  });

  it("connect adds an account with its discovered calendars", async () => {
    const hook = setup();
    await ready(hook);

    await act(async () => {
      await hook.result.current.connect(CONN);
    });

    expect(hook.result.current.accounts).toHaveLength(1);
    expect(hook.result.current.accounts[0]!.calendars).toHaveLength(2);
    expect(hook.result.current.accounts[0]!.calendars.every((c) => !c.enabled)).toBe(true);
  });

  it("toggleCalendar enables a calendar and materializes its folder", async () => {
    const hook = setup();
    await ready(hook);
    await act(async () => {
      await hook.result.current.connect(CONN);
    });

    const cal = hook.result.current.accounts[0]!.calendars[0]!;
    await act(async () => {
      await hook.result.current.toggleCalendar(cal.id, true, "#A8CDB4");
    });

    const updated = hook.result.current.accounts[0]!.calendars.find((c) => c.id === cal.id)!;
    expect(updated.enabled).toBe(true);
    expect(updated.color).toBe("#A8CDB4");
    expect(updated.folderId).not.toBeNull();
  });

  // Enabling a calendar only pokes the backfill, so the freshness that first sync stamps lands after
  // the hook's post-toggle read; the pass event pulls it in.
  it("re-reads the panel when a background pass completes", async () => {
    const hook = renderHookWithProviders(() => ({
      storage: useWorkspace().storage,
      sync: useCalendarSync(),
    }));
    await waitFor(() => expect(hook.result.current.sync.loading).toBe(false));
    await act(async () => {
      await hook.result.current.sync.connect(CONN);
    });
    const account = hook.result.current.sync.accounts[0]!;
    const cal = account.calendars[0]!;
    await act(async () => {
      await hook.result.current.sync.toggleCalendar(cal.id, true, "#A8CDB4");
    });
    const shown = () =>
      hook.result.current.sync.accounts[0]!.calendars.find((c) => c.id === cal.id)!;
    expect(shown().lastSyncedAt).toBeNull();

    await act(async () => {
      await hook.result.current.storage!.resyncSyncAccount(account.id);
      passHandlers.forEach((h) => h({ payload: { failedAccountIds: [] } }));
    });

    await waitFor(() => expect(shown().lastSyncedAt).not.toBeNull());
  });

  it("keeps the accounts the latest background pass reported failing, and only those", async () => {
    const hook = setup();
    await ready(hook);

    act(() => {
      passHandlers.forEach((h) => h({ payload: { failedAccountIds: ["a"] } }));
    });
    await waitFor(() => expect([...hook.result.current.failedAccountIds]).toEqual(["a"]));

    act(() => {
      passHandlers.forEach((h) => h({ payload: { failedAccountIds: [] } }));
    });
    await waitFor(() => expect(hook.result.current.failedAccountIds.size).toBe(0));
  });

  it("recolorCalendar changes the colour without flipping enabled", async () => {
    const hook = setup();
    await ready(hook);
    await act(async () => {
      await hook.result.current.connect(CONN);
    });
    const cal = hook.result.current.accounts[0]!.calendars[0]!;

    await act(async () => {
      await hook.result.current.recolorCalendar(cal.id, "#D9577A");
    });

    const updated = hook.result.current.accounts[0]!.calendars.find((c) => c.id === cal.id)!;
    expect(updated.color).toBe("#D9577A");
    expect(updated.enabled).toBe(false);
  });

  it("recolorCalendar patches the enabled calendar's folder colour in place", async () => {
    const hook = renderHookWithProviders(() => ({
      pages: usePages(),
      sync: useCalendarSync(),
    }));
    await waitFor(() => expect(hook.result.current.sync.loading).toBe(false));
    await act(async () => {
      await hook.result.current.sync.connect(CONN);
    });
    const cal = hook.result.current.sync.accounts[0]!.calendars[0]!;
    await act(async () => {
      await hook.result.current.sync.toggleCalendar(cal.id, true, "#A8CDB4");
    });
    const folderId = hook.result.current.sync.accounts[0]!.calendars.find(
      (c) => c.id === cal.id
    )!.folderId!;

    await act(async () => {
      await hook.result.current.sync.recolorCalendar(cal.id, "#D9577A");
    });

    expect(hook.result.current.pages.folders.find((f) => f.id === folderId)?.color).toBe("#D9577A");
  });

  it("a sidebar recolour reaches the calendar, so the panel swatch follows it", async () => {
    const hook = renderHookWithProviders(() => ({
      pages: usePages(),
      sync: useCalendarSync(),
      ws: useWorkspace(),
    }));
    await waitFor(() => expect(hook.result.current.sync.loading).toBe(false));
    await act(async () => {
      await hook.result.current.sync.connect(CONN);
    });
    const account = hook.result.current.sync.accounts[0]!;
    const cal = account.calendars[0]!;
    await act(async () => {
      await hook.result.current.sync.toggleCalendar(cal.id, true, "#A8CDB4");
    });
    const folderId = hook.result.current.sync.accounts[0]!.calendars.find(
      (c) => c.id === cal.id
    )!.folderId!;

    await act(async () => {
      await hook.result.current.pages.updateFolder(folderId, { color: "#D9577A" });
    });

    const calendars = await hook.result.current.ws.storage!.listSyncCalendars(account.id);
    expect(calendars.find((c) => c.id === cal.id)?.color).toBe("#D9577A");
  });

  it("resync records per-calendar results and clears the busy flag", async () => {
    const hook = setup();
    await ready(hook);
    await act(async () => {
      await hook.result.current.connect(CONN);
    });
    const account = hook.result.current.accounts[0]!;
    const cal = account.calendars[0]!;
    await act(async () => {
      await hook.result.current.toggleCalendar(cal.id, true, "#A8CDB4");
    });

    await act(async () => {
      await hook.result.current.resync(account.id);
    });

    // See `ResultMap` in useCalendarSync.ts for why it's keyed by row id.
    expect(hook.result.current.results[cal.id]).toBe("synced");
    expect(hook.result.current.busyAccountId).toBeNull();
  });

  // The two menu actions differ only in which command they run, so the wiring is
  // the whole assertion: a refresh routed to the incremental poll would look
  // identical in the panel and quietly not repair anything.
  it("refreshFromCalendar runs the full refresh, not the incremental resync", async () => {
    const hook = setupWithWorkspace();
    const account = await connectedAccount(hook);
    const cal = account.calendars[0]!;
    await act(async () => {
      await hook.result.current.sync.toggleCalendar(cal.id, true, "#A8CDB4");
    });
    const refresh = vi.spyOn(hook.result.current.ws.storage!, "refreshSyncAccount");
    const resync = vi.spyOn(hook.result.current.ws.storage!, "resyncSyncAccount");

    await act(async () => {
      await hook.result.current.sync.refreshFromCalendar(account.id);
    });

    expect(refresh).toHaveBeenCalledWith(account.id);
    expect(resync).not.toHaveBeenCalled();
    expect(hook.result.current.sync.results[cal.id]).toBe("synced");
    expect(hook.result.current.sync.busyAccountId).toBeNull();
  });

  it("prunes a calendar's result when it's toggled, so no stale dot lingers", async () => {
    const hook = setup();
    await ready(hook);
    await act(async () => {
      await hook.result.current.connect(CONN);
    });
    const account = hook.result.current.accounts[0]!;
    const cal = account.calendars[0]!;
    await act(async () => {
      await hook.result.current.toggleCalendar(cal.id, true, "#A8CDB4");
      await hook.result.current.resync(account.id);
    });
    expect(hook.result.current.results[cal.id]).toBe("synced");

    await act(async () => {
      await hook.result.current.toggleCalendar(cal.id, false, "#A8CDB4");
    });
    expect(hook.result.current.results[cal.id]).toBeUndefined();
  });

  it("prunes results when an account is disconnected", async () => {
    const hook = setup();
    await ready(hook);
    await act(async () => {
      await hook.result.current.connect(CONN);
    });
    const account = hook.result.current.accounts[0]!;
    const cal = account.calendars[0]!;
    await act(async () => {
      await hook.result.current.toggleCalendar(cal.id, true, "#A8CDB4");
      await hook.result.current.resync(account.id);
    });
    expect(hook.result.current.results[cal.id]).toBe("synced");

    await act(async () => {
      await hook.result.current.disconnect(account.id);
    });
    expect(hook.result.current.results[cal.id]).toBeUndefined();
  });

  it("disconnect removes the account", async () => {
    const hook = setup();
    await ready(hook);
    await act(async () => {
      await hook.result.current.connect(CONN);
    });
    const account = hook.result.current.accounts[0]!;

    await act(async () => {
      await hook.result.current.disconnect(account.id);
    });

    expect(hook.result.current.accounts).toEqual([]);
  });

  // Why these need catching (unlike connect): see actionError in useCalendarSync.ts.
  describe("surfaces action failures instead of swallowing them", () => {
    it("disconnect failure surfaces as error, keeps the account", async () => {
      const hook = setupWithWorkspace();
      const account = await connectedAccount(hook);
      vi.spyOn(hook.result.current.ws.storage!, "disconnectSyncAccount").mockRejectedValueOnce(
        new StorageError("Db", "db error: keychain locked")
      );

      await act(async () => {
        await hook.result.current.sync.disconnect(account.id);
      });

      expect(hook.result.current.sync.error).toMatch(/^Storage error while disconnecting/);
      expect(hook.result.current.sync.accounts).toHaveLength(1);
    });

    it("toggleCalendar failure surfaces as error", async () => {
      const hook = setupWithWorkspace();
      const account = await connectedAccount(hook);
      const cal = account.calendars[0]!;
      vi.spyOn(hook.result.current.ws.storage!, "toggleSyncCalendar").mockRejectedValueOnce(
        new StorageError("Io", "io: folder write failed")
      );

      await act(async () => {
        await hook.result.current.sync.toggleCalendar(cal.id, true, "#A8CDB4");
      });

      expect(hook.result.current.sync.error).toMatch(/^Disk error while updating the calendar/);
    });

    it("resync failure surfaces as error and still clears the busy flag", async () => {
      const hook = setupWithWorkspace();
      const account = await connectedAccount(hook);
      vi.spyOn(hook.result.current.ws.storage!, "resyncSyncAccount").mockRejectedValueOnce(
        new StorageError("Network", "network: dns error")
      );

      await act(async () => {
        await hook.result.current.sync.resync(account.id);
      });

      expect(hook.result.current.sync.error).toMatch(/^Couldn't reach the network while syncing/);
      expect(hook.result.current.sync.busyAccountId).toBeNull();
    });

    it("a resync that fails on one calendar still shows what the others synced", async () => {
      const hook = renderHookWithProviders(() => ({
        pages: usePages(),
        sync: useCalendarSync(),
        ws: useWorkspace(),
      }));
      const account = await connectedAccount(hook);
      const storage = hook.result.current.ws.storage!;
      vi.spyOn(storage, "resyncSyncAccount").mockImplementationOnce(async () => {
        await storage.createFolder({ name: "Synced before the failure", parentId: null });
        throw new StorageError("Db", "db error: database is locked");
      });

      await act(async () => {
        await hook.result.current.sync.resync(account.id);
      });

      expect(hook.result.current.sync.error).toMatch(/^Storage error while syncing the account/);
      expect(hook.result.current.pages.folders.map((f) => f.name)).toContain(
        "Synced before the failure"
      );
    });

    it("a resync that fails for a reason other than the network doesn't blame the connection", async () => {
      const hook = setupWithWorkspace();
      const account = await connectedAccount(hook);
      vi.spyOn(hook.result.current.ws.storage!, "resyncSyncAccount").mockRejectedValueOnce(
        new StorageError("Db", "db error: database is locked")
      );

      await act(async () => {
        await hook.result.current.sync.resync(account.id);
      });

      expect(hook.result.current.sync.error).toMatch(/^Storage error while syncing the account/);
      expect(hook.result.current.sync.error).not.toMatch(/connection|locked/);
    });

    it("an account list that can't be read stops loading and says so", async () => {
      vi.spyOn(MockStorageAdapter.prototype, "getSyncStatus").mockRejectedValueOnce(
        new StorageError("Db", "db error: database is locked")
      );
      const hook = setup();

      await waitFor(() => expect(hook.result.current.loading).toBe(false));
      expect(hook.result.current.error).toMatch(/reading your calendar accounts/);
    });

    it("a later successful action clears a stale error", async () => {
      const hook = setupWithWorkspace();
      const account = await connectedAccount(hook);
      vi.spyOn(hook.result.current.ws.storage!, "resyncSyncAccount").mockRejectedValueOnce(
        new StorageError("Network", "network: dns error")
      );
      await act(async () => {
        await hook.result.current.sync.resync(account.id);
      });
      expect(hook.result.current.sync.error).toMatch(/^Couldn't reach the network while syncing/);

      await act(async () => {
        await hook.result.current.sync.resync(account.id);
      });
      expect(hook.result.current.sync.error).toBeNull();
    });
  });
});
