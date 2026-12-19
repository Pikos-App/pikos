import { NoopPlatformAdapter } from "@pikos/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setPlatform } from "@/shared/platform";

import { GeneralSettingsFeedback } from "./GeneralSettingsFeedback";

afterEach(() => {
  cleanup();
  setPlatform(null);
  vi.unstubAllGlobals();
});

describe("GeneralSettingsFeedback", () => {
  it.each([
    [true, "What Pikos stores, and that it stays on this device unless you turn on iCloud sync."],
    [false, "What Pikos stores, and that it stays on this device."],
  ])("says where data is kept when the build's iCloud sync is %s", (hasSync, line) => {
    vi.stubGlobal("__PIKOS_ICLOUD_SYNC__", hasSync);
    render(<GeneralSettingsFeedback />);

    expect(screen.getByText(line)).toBeInTheDocument();
  });

  // qa: SET-10:4
  it("copies the feedback address and says so", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<GeneralSettingsFeedback />);

    fireEvent.click(screen.getByRole("button", { name: "Copy email" }));

    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("hello@pikos.app");
  });

  // qa: SET-10:4
  it("reports a bug on the bug page with the OS and version filled in", () => {
    vi.stubGlobal("__APP_VERSION__", "9.9.9");
    const platform = new NoopPlatformAdapter();
    setPlatform(platform);
    render(<GeneralSettingsFeedback />);

    fireEvent.click(screen.getByRole("button", { name: "Report a bug" }));

    const opened = platform.calls.find((c) => c.method === "openExternal");
    const url = new URL(String(opened?.args[0]));
    expect(url.origin + url.pathname).toBe("https://pikos.app/bugs");
    expect(url.searchParams.get("os")).toMatch(/^(macOS|Linux)$/);
    expect(url.searchParams.get("version")).toBe("9.9.9");
  });

  // qa: SET-10:4
  it("opens the privacy page, as the phone's About does", () => {
    const platform = new NoopPlatformAdapter();
    setPlatform(platform);
    render(<GeneralSettingsFeedback />);

    fireEvent.click(screen.getByRole("button", { name: "Open privacy page" }));

    expect(platform.calls).toContainEqual({
      args: ["https://pikos.app/privacy"],
      method: "openExternal",
    });
  });
});
