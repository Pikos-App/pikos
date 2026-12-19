import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type PassHandler = (event: { payload: { failedAccountIds: string[] } }) => void;
const passHandlers: PassHandler[] = [];
vi.mock("@tauri-apps/api/event", () => ({
  listen: (event: string, handler: PassHandler) => {
    if (event === "calendar-sync:pass") passHandlers.push(handler);
    return Promise.resolve(() => {});
  },
}));

import type { StorageAdapter } from "@pikos/core";

import { useCalendarDate } from "@/shared/context/CalendarDateContext";
import { useUI } from "@/shared/context/UIContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { renderWithProviders } from "@/test/renderWithProviders";

import { CalendarSyncSettings } from "./CalendarSyncSettings";

let storage: StorageAdapter;
let ui: ReturnType<typeof useUI> & ReturnType<typeof useCalendarDate>;

function Probe() {
  const workspace = useWorkspace();
  const current = { ...useUI(), ...useCalendarDate() };
  useEffect(() => {
    if (workspace.storage) storage = workspace.storage;
    ui = current;
  });

  return null;
}

beforeEach(() => {
  localStorage.clear();
  passHandlers.length = 0;
});
afterEach(cleanup);

async function turnOnPersonal() {
  renderWithProviders(
    <>
      <Probe />
      <CalendarSyncSettings />
    </>
  );
  await screen.findByText(/No accounts connected yet/);
  act(() => ui.setSettingsOpen(true));
  fireEvent.click(screen.getByRole("button", { name: "Add account…" }));
  fireEvent.click(await screen.findByText("Other calendar"));
  fireEvent.change(screen.getByLabelText("Server URL"), {
    target: { value: "https://caldav.example.com" },
  });
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: "me@example.com" } });
  fireEvent.change(screen.getByLabelText("App password"), { target: { value: "app-pw-1234" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  fireEvent.click(await screen.findByRole("switch", { name: "Sync Personal" }));
  await screen.findByText("Events from Personal are on their way…");
}

function finishPass() {
  passHandlers.forEach((h) => h({ payload: { failedAccountIds: [] } }));
}

async function syncWithEvents(count: number) {
  const [account] = await storage.getSyncStatus();
  const folderId = account!.calendars.find((c) => c.displayName === "Personal")!.folderId!;
  vi.spyOn(storage, "countViews").mockResolvedValue({
    folders: { [folderId]: count },
    inbox: 0,
    today: 0,
    upcoming: 0,
  });
  await storage.resyncSyncAccount(account!.id);
  finishPass();
}

describe("a calendar switched on", () => {
  // qa: SYNC-43:4
  it("says its events are coming, then how many came, and leads to this week", async () => {
    await turnOnPersonal();
    act(() => ui.setReferenceDate(new Date(2020, 0, 1)));
    expect(screen.queryByRole("button", { name: "See your week" })).toBeNull();

    await act(() => syncWithEvents(2));

    expect(screen.getByText("2 events came in from Personal")).toBeInTheDocument();
    expect(ui.settingsOpen).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "See your week" }));

    expect(ui.settingsOpen).toBe(false);
    expect(ui.rightPanel).toBe("calendar");
    expect(ui.referenceDate.toDateString()).toBe(new Date().toDateString());
  });

  // qa: SYNC-43:4
  it("says nothing has come yet when a pass ends without it, then counts what comes later", async () => {
    await turnOnPersonal();

    await act(() => {
      finishPass();
      return Promise.resolve();
    });
    await screen.findByText("Nothing from Personal yet. Pikos keeps trying.");

    await act(() => syncWithEvents(1));
    expect(screen.getByText("1 event came in from Personal")).toBeInTheDocument();
  });

  // qa: SYNC-43:4
  it("says a calendar with nothing in it synced, with no week to go and see", async () => {
    await turnOnPersonal();

    await act(() => syncWithEvents(0));

    expect(screen.getByText("Personal synced, with no events to bring in")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "See your week" })).toBeNull();
  });
});
