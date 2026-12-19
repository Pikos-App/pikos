import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/renderWithProviders";

import { CalendarSyncSettings } from "./CalendarSyncSettings";

// globals: false in vitest config → @testing-library's auto-cleanup never runs,
// so this file unmounts between tests by hand.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function connectAccount() {
  fireEvent.click(await screen.findByRole("button", { name: "Add account…" }));
  fireEvent.click(await screen.findByText("Other calendar"));
  fireEvent.change(screen.getByLabelText("Server URL"), {
    target: { value: "https://caldav.example.com" },
  });
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: "me@example.com" } });
  fireEvent.change(screen.getByLabelText("App password"), { target: { value: "app-pw-1234" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
}

async function connectGoogleAccount() {
  fireEvent.click(await screen.findByRole("button", { name: "Add account…" }));
  fireEvent.click(await screen.findByRole("button", { name: /Google Calendar/ }));
}

describe("CalendarSyncSettings", () => {
  it.each([
    [true, /Your pages stay on this device unless you turn on iCloud sync\.$/],
    [false, /Your pages stay on this device\.$/],
  ])("says where pages are kept when the build's iCloud sync is %s", async (hasSync, line) => {
    vi.stubGlobal("__PIKOS_ICLOUD_SYNC__", hasSync);
    renderWithProviders(<CalendarSyncSettings />);

    expect(await screen.findByText(line)).toBeInTheDocument();
  });

  it("shows the empty state before any account is connected", async () => {
    renderWithProviders(<CalendarSyncSettings />);
    expect(await screen.findByText(/No accounts connected yet/)).toBeInTheDocument();
  });

  it("connects a CalDAV account and lists its discovered calendars", async () => {
    renderWithProviders(<CalendarSyncSettings />);
    await connectAccount();

    expect(await screen.findByText("Personal")).toBeInTheDocument();
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Sync Personal" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Sync Work" })).not.toBeChecked();
  });

  // Two providers on one account list: each keeps its own calendars and disable scope, so neither shadows the other.
  it("shows a CalDAV and a Google account side by side", async () => {
    renderWithProviders(<CalendarSyncSettings />);
    await connectAccount();
    expect(await screen.findByText("Personal")).toBeInTheDocument();

    await connectGoogleAccount();
    expect(await screen.findByText("Team")).toBeInTheDocument();
    expect(screen.getByText("Personal")).toBeInTheDocument();
    expect(screen.getByText("Work")).toBeInTheDocument();
  });

  it("disabling one account's calendar leaves the other account's alone", async () => {
    renderWithProviders(<CalendarSyncSettings />);
    await connectAccount();
    expect(await screen.findByText("Personal")).toBeInTheDocument();
    await connectGoogleAccount();
    expect(await screen.findByText("Team")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Sync Team" }));

    await waitFor(() => expect(screen.getByLabelText("Team: Not synced yet")).toBeInTheDocument());
    expect(screen.getByRole("switch", { name: "Sync Personal" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Sync Work" })).not.toBeChecked();
  });

  it("toggles a calendar on, flipping its switch and status dot", async () => {
    renderWithProviders(<CalendarSyncSettings />);
    await connectAccount();

    const personal = await screen.findByRole("switch", { name: "Sync Personal" });
    expect(personal).toHaveAttribute("aria-checked", "false");

    fireEvent.click(personal);

    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Sync Personal" })).toHaveAttribute(
        "aria-checked",
        "true"
      )
    );
    // Enabled but never polled in the mock, so "Not synced yet".
    expect(screen.getByLabelText("Personal: Not synced yet")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Sync Work" })).not.toBeChecked();
  });

  it("recolours a calendar from the palette", async () => {
    renderWithProviders(<CalendarSyncSettings />);
    await connectAccount();

    fireEvent.click(await screen.findByRole("button", { name: "Colour for Personal" }));
    fireEvent.click(screen.getByRole("button", { name: "Sage" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Colour for Personal" })).toHaveStyle({
        backgroundColor: "#A8CDB4",
      })
    );
  });
});
