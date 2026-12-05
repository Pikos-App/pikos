import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SidebarSyncingNote } from "./SidebarSyncingNote";

const invoke = vi.hoisted(() => vi.fn());
const statusChanged = vi.hoisted(() => ({ current: () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (_event: string, handler: () => void) => {
    statusChanged.current = handler;
    return Promise.resolve(() => {});
  },
}));

let syncing = false;

async function transportSays(next: boolean) {
  syncing = next;
  await act(async () => {
    statusChanged.current();
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("SidebarSyncingNote", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    syncing = false;
    invoke.mockImplementation(() =>
      Promise.resolve({ action: "none", on: true, syncing, text: "Up to date" })
    );
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // qa: CLOUD-142:2
  it("says Syncing… once a sync has run past a second, and nothing once it ends", async () => {
    render(<SidebarSyncingNote />);
    await wait(0);

    await transportSays(true);
    await wait(900);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    await wait(200);
    expect(screen.getByRole("status")).toHaveTextContent("Syncing…");

    await transportSays(false);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  // qa: CLOUD-142:2
  it("shows nothing for a sync that ends within the second", async () => {
    render(<SidebarSyncingNote />);
    await wait(0);

    await transportSays(true);
    await wait(500);
    await transportSays(false);
    await wait(2000);

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});
