import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { STILL_GOING_AFTER_MS } from "@/shared/hooks/useStillGoing";

import { UpdateDialog } from "./UpdateDialog";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("UpdateDialog while downloading", () => {
  // qa: UPD-05
  it("says it's downloading, then that it's still downloading after a few seconds", async () => {
    vi.useFakeTimers();
    render(
      <UpdateDialog
        updater={{
          checkForUpdates: vi.fn(),
          dismiss: vi.fn(),
          installUpdate: vi.fn(),
          skipVersion: vi.fn(),
          status: { state: "downloading" },
        }}
      />
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Downloading the update. Pikos will restart automatically.");

    await act(() => vi.advanceTimersByTime(STILL_GOING_AFTER_MS));
    expect(dialog).toHaveTextContent(
      "Still downloading. A slow connection takes a while, and Pikos restarts once it's in."
    );
  });
});
