// Exports run through the storage adapter, which under VITE_TEST_MODE is the
// MockStorageAdapter the provider tree builds. Spying on the prototype reads
// the arguments each Export button sends without stubbing the whole context.

import { NoopPlatformAdapter } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { STILL_GOING_AFTER_MS } from "@/shared/hooks/useStillGoing";
import { setPlatform } from "@/shared/platform";
import { renderWithProviders } from "@/test/renderWithProviders";

import { CalendarSyncSettings } from "./CalendarSyncSettings";
import { DataSettings } from "./DataSettings";

const exportWorkspace = vi.spyOn(MockStorageAdapter.prototype, "exportWorkspace");

afterEach(() => {
  cleanup();
  exportWorkspace.mockClear();
  setPlatform(null);
  vi.unstubAllGlobals();
});

function renderDataSettings(withSyncPanel = false) {
  return renderWithProviders(
    <>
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
  fireEvent.click(await screen.findByRole("button", { name: "Add account" }));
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
    renderDataSettings();

    expect(await screen.findByText(line)).toBeInTheDocument();
  });
});

describe("DataSettings export", () => {
  // qa: EXP-08:5
  it("leaves the calendar toggle out until a calendar is synced", async () => {
    renderDataSettings();
    expect(await screen.findByRole("button", { name: "CSV" })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: /Include synced calendar events/ })).toBeNull();
  });

  // qa: EXP-08:5
  it("exports without the synced calendar's events by default", async () => {
    renderDataSettings();
    fireEvent.click(await screen.findByRole("button", { name: "CSV" }));

    await waitFor(() =>
      expect(exportWorkspace).toHaveBeenCalledWith("csv", { includeSynced: false })
    );
  });

  it("exports the calendar without the synced events by default", async () => {
    renderDataSettings();
    fireEvent.click(await screen.findByRole("button", { name: "Calendar (.ics)" }));

    await waitFor(() =>
      expect(exportWorkspace).toHaveBeenCalledWith("ics", { includeSynced: false })
    );
  });

  // qa: EXP-08:5
  it("includes them in every page export once the toggle is on", async () => {
    renderDataSettings(true);
    await connectAndEnableCalendar();

    fireEvent.click(await screen.findByLabelText("Include synced calendar events"));
    fireEvent.click(screen.getByRole("button", { name: "CSV" }));
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    fireEvent.click(screen.getByRole("button", { name: "Calendar (.ics)" }));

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
      ["Back up", "/mock/pikos-backup.sqlite"],
      ["CSV", "/mock/pikos-export.csv"],
    ] as const) {
      const button = await screen.findByRole("button", { name: label });
      fireEvent.click(button);
      const row = button.parentElement!.parentElement!;
      expect(await within(row).findByText("Saved to Downloads")).toBeInTheDocument();
      fireEvent.click(within(row).getByRole("button", { name: "Show in Finder" }));
      expect(platform.calls).toContainEqual({ args: [path], method: "revealInDir" });
    }
  });

  // qa: EXP-17
  it("an export says it's saving, then that it's still saving after a few seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    exportWorkspace.mockReturnValueOnce(new Promise(() => {}));
    try {
      renderDataSettings();
      const button = await screen.findByRole("button", { name: "CSV" });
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
