// Exports run through the storage adapter, which under VITE_TEST_MODE is the
// MockStorageAdapter the provider tree builds. Spying on the prototype reads
// the arguments each Export button sends without stubbing the whole context.

import { NoopPlatformAdapter } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { STILL_GOING_AFTER_MS } from "@/shared/hooks/useStillGoing";
import { setPlatform } from "@/shared/platform";
import { renderWithProviders } from "@/test/renderWithProviders";

import type { ICloudSyncState } from "../hooks/useICloudSync";
import { CalendarSyncSettings } from "./CalendarSyncSettings";
import { DataSettings } from "./DataSettings";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const statusListeners = vi.hoisted(() => new Set<() => void>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: (_event: string, onEvent: () => void) => {
    statusListeners.add(onEvent);
    return Promise.resolve(() => statusListeners.delete(onEvent));
  },
}));

function announceStatus() {
  for (const onEvent of statusListeners) onEvent();
}

const exportWorkspace = vi.spyOn(MockStorageAdapter.prototype, "exportWorkspace");

afterEach(() => {
  cleanup();
  exportWorkspace.mockClear();
  invoke.mockReset();
  setPlatform(null);
  vi.unstubAllGlobals();
});

type Workspace = ReturnType<typeof useWorkspace>;

function WorkspaceProbe({ onReady }: { onReady: (workspace: Workspace) => void }) {
  onReady(useWorkspace());
  return null;
}

function renderDataSettings(
  withSyncPanel = false,
  onReady: (workspace: Workspace) => void = () => {}
) {
  return renderWithProviders(
    <>
      <WorkspaceProbe onReady={onReady} />
      {withSyncPanel && <CalendarSyncSettings />}
      <DataSettings
        claimImportReturnFocus={() => false}
        importState={{ step: "idle" }}
        lastImportResult={null}
        onClearImport={() => {}}
        onUndoImport={() => Promise.resolve()}
        parseCSVFile={() => {}}
        parseMarkdownDir={() => Promise.resolve()}
        resetImport={() => {}}
        usageStats={null}
      />
    </>
  );
}

/** Enabling a calendar is the only path that creates an external-calendar folder. */
async function connectAndEnableCalendar() {
  fireEvent.click(await screen.findByRole("button", { name: "Add account…" }));
  fireEvent.click(await screen.findByText("Other calendar"));
  fireEvent.change(screen.getByLabelText("Server URL"), {
    target: { value: "https://caldav.example.com" },
  });
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: "me@example.com" } });
  fireEvent.change(screen.getByLabelText("App password"), { target: { value: "app-pw-1234" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  fireEvent.click(await screen.findByRole("switch", { name: "Sync Personal" }));
}

describe("DataSettings workspace", () => {
  it.each([
    [true, "Your pages stay on this device unless you turn on iCloud sync."],
    [false, "Your pages stay on this device."],
  ])("says where pages are kept when the build's iCloud sync is %s", async (hasSync, line) => {
    vi.stubGlobal("__PIKOS_ICLOUD_SYNC__", hasSync);
    invoke.mockResolvedValue({ action: "none", on: false, text: "Off" });
    renderDataSettings();

    expect(await screen.findByText(line)).toBeInTheDocument();
  });
});

describe("DataSettings delete all data", () => {
  async function askToDelete() {
    renderDataSettings();
    const button = await screen.findByRole("button", { name: "Delete" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);

    return screen.findByRole("alertdialog", { name: "Delete all data on this device?" });
  }

  // qa: TRASH-08:4
  it("says the iCloud copy stays and sync turns off while sync is on", async () => {
    vi.stubGlobal("__PIKOS_ICLOUD_SYNC__", true);
    invoke.mockResolvedValue({ action: "none", on: true, text: "Up to date" });

    const dialog = await askToDelete();

    await waitFor(() =>
      expect(dialog).toHaveTextContent(
        "if you want a copy. The copy in iCloud stays, and iCloud sync turns off on this device until you turn it on again."
      )
    );
  });

  it("leaves iCloud out while sync is off", async () => {
    vi.stubGlobal("__PIKOS_ICLOUD_SYNC__", true);
    invoke.mockResolvedValue({ action: "none", on: false, text: "Off" });

    const dialog = await askToDelete();

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("icloud_sync_state", undefined));
    expect(dialog).not.toHaveTextContent("iCloud");
  });

  it("never asks about sync in a build without it", async () => {
    vi.stubGlobal("__PIKOS_ICLOUD_SYNC__", false);

    const dialog = await askToDelete();

    expect(dialog).not.toHaveTextContent("iCloud");
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("DataSettings while iCloud sync has unsent changes", () => {
  function syncSays(sync: Partial<ICloudSyncState>) {
    vi.stubGlobal("__PIKOS_ICLOUD_SYNC__", true);
    invoke.mockResolvedValue({
      action: "none",
      guard: "clear",
      on: true,
      progress: "",
      sentPercent: null,
      stopped: false,
      syncing: false,
      text: "Up to date",
      toSend: 0,
      ...sync,
    });
  }

  async function renderAndFindActions() {
    let ws!: Workspace;
    renderDataSettings(false, (next) => (ws = next));
    await act(async () => {
      await ws.selectWorkspace();
    });
    const [restore] = await screen.findAllByRole("button", { name: /^Restore the backup/ });

    return {
      importCSV: screen.getByRole("button", { name: "Select file…" }),
      importFolder: screen.getByRole("button", { name: "Select folder…" }),
      remove: screen.getByRole("button", { name: "Delete" }),
      restore: restore!,
    };
  }

  // qa: CLOUD-151:4
  it("turns delete, restore and import off with the count, and on again once sent", async () => {
    syncSays({ guard: "sending", sentPercent: 62, syncing: true, toSend: 1284 });
    const actions = await renderAndFindActions();

    expect(await screen.findByText("Sending 1,284 changes to iCloud")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "62");
    for (const button of Object.values(actions)) expect(button).toBeDisabled();

    syncSays({});
    act(() => announceStatus());

    await waitFor(() => expect(actions.remove).toBeEnabled());
    for (const button of Object.values(actions)) expect(button).toBeEnabled();
    expect(screen.queryByText(/to iCloud$/)).toBeNull();
  });

  // qa: CLOUD-152:3
  it("leaves them on with what would be lost while sync is stuck", async () => {
    syncSays({ guard: "stuck", stopped: true, text: "Couldn't sync: Offline", toSend: 1284 });
    const actions = await renderAndFindActions();
    await waitFor(() => expect(actions.remove).toBeEnabled());
    for (const button of Object.values(actions)) expect(button).toBeEnabled();
    expect(
      screen.getByText("1,284 changes haven’t reached iCloud yet. What you import waits too.")
    ).toBeInTheDocument();

    fireEvent.click(actions.restore);
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "1,284 changes haven’t reached iCloud yet. Restore now and your other devices never get them."
    );
    fireEvent.click(screen.getByRole("button", { name: "Keep current data" }));

    fireEvent.click(actions.remove);
    expect(
      screen.getByRole("alertdialog", { name: "Delete all data on this device?" })
    ).toHaveTextContent(
      "1,284 changes haven’t reached iCloud yet. Delete now and your other devices never get them."
    );
  });

  it("deletes nothing when a send starts while the confirm is open", async () => {
    const wipe = vi.spyOn(MockStorageAdapter.prototype, "wipeAllData");
    syncSays({});
    const actions = await renderAndFindActions();
    await waitFor(() => expect(actions.remove).toBeEnabled());
    fireEvent.click(actions.remove);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "delete" } });

    syncSays({ guard: "sending", toSend: 1 });
    act(() => announceStatus());
    await screen.findByText("Sending 1 change to iCloud");
    fireEvent.click(screen.getByRole("button", { name: "Delete all data" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.queryByText("Deleting all data…")).toBeNull();
    expect(wipe).not.toHaveBeenCalled();
  });

  it("warns rather than blocks when what waits can't be read", async () => {
    syncSays({});
    invoke.mockRejectedValue(new Error("no such table"));
    const actions = await renderAndFindActions();
    await waitFor(() => expect(actions.remove).toBeEnabled());

    fireEvent.click(actions.remove);

    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Pikos couldn’t tell what has reached iCloud. Delete now and your other devices may miss your latest changes."
    );
  });
});

describe("DataSettings export", () => {
  // qa: EXP-08:5
  it("leaves the calendar toggle out until a calendar is synced", async () => {
    renderDataSettings();
    expect(await screen.findByRole("button", { name: "Export CSV" })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: /Include synced calendar events/ })).toBeNull();
  });

  // qa: EXP-08:5
  it("exports without the synced calendar's events by default", async () => {
    renderDataSettings();
    fireEvent.click(await screen.findByRole("button", { name: "Export CSV" }));

    await waitFor(() =>
      expect(exportWorkspace).toHaveBeenCalledWith("csv", { includeSynced: false })
    );
  });

  it("exports the calendar without the synced events by default", async () => {
    renderDataSettings();
    fireEvent.click(await screen.findByRole("button", { name: "Export Calendar (.ics)" }));

    await waitFor(() =>
      expect(exportWorkspace).toHaveBeenCalledWith("ics", { includeSynced: false })
    );
  });

  // qa: EXP-08:5
  it("includes them in every page export once the toggle is on", async () => {
    renderDataSettings(true);
    await connectAndEnableCalendar();

    fireEvent.click(await screen.findByLabelText("Include synced calendar events"));
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    fireEvent.click(screen.getByRole("button", { name: "Export Markdown" }));
    fireEvent.click(screen.getByRole("button", { name: "Export Calendar (.ics)" }));

    await waitFor(() => {
      expect(exportWorkspace).toHaveBeenCalledWith("csv", { includeSynced: true });
      expect(exportWorkspace).toHaveBeenCalledWith("markdown", { includeSynced: true });
      expect(exportWorkspace).toHaveBeenCalledWith("ics", { includeSynced: true });
    });
  });
});

describe("DataSettings export rows", () => {
  // qa: EXP-01:2, EXP-02:3
  it("an SQLite or CSV export says where it saved and shows the file in Finder", async () => {
    const platform = new NoopPlatformAdapter();
    setPlatform(platform);
    renderDataSettings();

    for (const [label, path] of [
      ["Export SQLite backup", "/mock/pikos-backup.sqlite"],
      ["Export CSV", "/mock/pikos-export.csv"],
    ] as const) {
      const button = await screen.findByRole("button", { name: label });
      fireEvent.click(button);
      const row = button.parentElement!.parentElement!;
      expect(await within(row).findByText("Saved to Downloads")).toBeInTheDocument();
      fireEvent.click(within(row).getByRole("button", { name: "Show in Finder" }));
      expect(platform.calls).toContainEqual({ args: [path], method: "revealInDir" });
    }
  });

  // qa: EXP-18:3
  it("a Markdown export that left something out says what beside its Show in Finder", async () => {
    exportWorkspace.mockResolvedValueOnce({
      path: "/mock/pikos-markdown",
      shortfall: "1 image isn’t in the export.",
    });
    renderDataSettings();
    const button = await screen.findByRole("button", { name: "Export Markdown" });
    fireEvent.click(button);

    const row = button.parentElement!.parentElement!;
    expect(await within(row).findByRole("status")).toHaveTextContent(
      "Saved to Downloads. 1 image isn’t in the export."
    );
    expect(within(row).getByRole("button", { name: "Show in Finder" })).toBeInTheDocument();
  });

  // qa: EXP-17
  it("an export says it's saving, then that it's still saving after a few seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    exportWorkspace.mockReturnValueOnce(new Promise(() => {}));
    try {
      renderDataSettings();
      const button = await screen.findByRole("button", { name: "Export CSV" });
      fireEvent.click(button);
      const row = button.parentElement!.parentElement!;
      expect(within(row).getByRole("status")).toHaveTextContent("Saving to Downloads…");

      await act(() => vi.advanceTimersByTime(STILL_GOING_AFTER_MS));
      expect(within(row).getByRole("status")).toHaveTextContent(
        "Still saving to Downloads. A large workspace takes a while."
      );
      expect(button).toBeDisabled();
    } finally {
      vi.useRealTimers();
    }
  });
});
