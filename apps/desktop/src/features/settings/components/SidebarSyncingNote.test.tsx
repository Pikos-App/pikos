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
const COUNTED = "Syncing 0%";
let progress = COUNTED;

async function transportSays(next: boolean, said = COUNTED) {
  syncing = next;
  progress = said;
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
      Promise.resolve({
        action: "none",
        on: true,
        progress,
        stopped: false,
        syncing,
        text: "Up to date",
      })
    );
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // qa: CLOUD-142:3
  it("counts a big sync once it has run past a second, and says nothing once it ends", async () => {
    render(<SidebarSyncingNote />);
    await wait(0);

    await transportSays(true);
    await wait(900);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    await wait(200);
    expect(screen.getByRole("status")).toHaveTextContent(COUNTED);

    await transportSays(false);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  // qa: CLOUD-142:3
  it("shows nothing for a sync that ends within the second", async () => {
    render(<SidebarSyncingNote />);
    await wait(0);

    await transportSays(true);
    await wait(500);
    await transportSays(false);
    await wait(2000);

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  // qa: CLOUD-142:3
  it("shows nothing for an everyday sync, however long it runs", async () => {
    render(<SidebarSyncingNote />);
    await wait(0);

    await transportSays(true, "");
    await wait(5000);

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  // qa: CLOUD-146:4
  it("counts a long send as each batch goes, and says nothing once it's done", async () => {
    render(<SidebarSyncingNote />);
    await wait(0);

    await transportSays(true, "Syncing 0%");
    await wait(1100);
    expect(screen.getByRole("status")).toHaveTextContent("Syncing 0%");

    await transportSays(true, "Syncing 10%");
    expect(screen.getByRole("status")).toHaveTextContent("Syncing 10%");

    await transportSays(false, "");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});
