import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ICloudSyncState } from "../hooks/useICloudSync";
import { ICloudNotSyncingBanner } from "./ICloudNotSyncingBanner";

const invoke = vi.hoisted(() => vi.fn());
const statusChanged = vi.hoisted(() => ({ current: () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (_event: string, handler: () => void) => {
    statusChanged.current = handler;
    return Promise.resolve(() => {});
  },
}));

const upToDate: ICloudSyncState = {
  action: "none",
  guard: "clear",
  on: true,
  progress: "",
  sentPercent: null,
  stopped: false,
  syncing: false,
  text: "Up to date",
  toSend: 0,
};
const otherAccount: ICloudSyncState = {
  ...upToDate,
  action: "useThisAccount",
  on: true,
  progress: "",
  stopped: true,
  syncing: false,
  text: "This device is signed in to a different iCloud account, so sync is paused.",
};

let state = upToDate;

async function transportSays(next: ICloudSyncState) {
  state = next;
  await act(async () => {
    statusChanged.current();
    await Promise.resolve();
  });
}

function banner() {
  return screen.queryByRole("region", { name: "iCloud not syncing" });
}

describe("ICloudNotSyncingBanner", () => {
  beforeEach(() => {
    state = upToDate;
    invoke.mockImplementation((command: string) =>
      Promise.resolve(command === "icloud_sync_state" ? state : null)
    );
  });

  afterEach(cleanup);

  // qa: CLOUD-144:3
  it("says sync has stopped with the line's own words and action, and goes once it recovers", async () => {
    render(<ICloudNotSyncingBanner />);
    await transportSays({ ...upToDate, text: "iCloud is busy right now." });
    expect(banner()).toBeNull();

    await transportSays(otherAccount);
    expect(banner()).toHaveTextContent(otherAccount.text);

    fireEvent.click(screen.getByRole("button", { name: "Sync with this account" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("icloud_sync_act", undefined));

    await transportSays(upToDate);
    expect(banner()).toBeNull();
  });

  // qa: CLOUD-144:3
  it("stays hidden for the line it showed, and comes back when sync stops another way", async () => {
    render(<ICloudNotSyncingBanner />);
    await transportSays(otherAccount);

    fireEvent.click(screen.getByRole("button", { name: "Hide until Pikos opens again" }));
    expect(banner()).toBeNull();

    await transportSays({ ...otherAccount, action: "none", text: "Couldn't sync: Offline" });
    expect(banner()).toHaveTextContent("Couldn't sync: Offline");
  });
});
