import { NoopPlatformAdapter } from "@pikos/core";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setPlatform } from "@/shared/platform";
import { renderWithProviders } from "@/test/renderWithProviders";

import { ReminderDropdown } from "./ReminderDropdown";

afterEach(() => {
  cleanup();
  setPlatform(null);
});

function openMenu() {
  fireEvent.pointerDown(screen.getByLabelText("Page reminders"), { button: 0, ctrlKey: false });
}

describe("ReminderDropdown while the system blocks notifications", () => {
  // qa: NOTIF-16
  it("says the reminder won't ring and offers System Settings", async () => {
    const platform = new NoopPlatformAdapter();
    vi.spyOn(platform, "checkNotificationPermission").mockResolvedValue(false);
    const request = vi.spyOn(platform, "requestNotificationPermission").mockResolvedValue(false);
    setPlatform(platform);
    renderWithProviders(<ReminderDropdown pageId="p1" />);

    await waitFor(() =>
      expect(screen.getByLabelText("Page reminders")).toHaveAttribute(
        "title",
        "Won't ring: notifications blocked by your system"
      )
    );
    openMenu();
    expect(await screen.findByText("Notifications blocked by your system")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Open System Settings" }));

    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  });

  it("says nothing once the system allows notifications again", async () => {
    const platform = new NoopPlatformAdapter();
    vi.spyOn(platform, "checkNotificationPermission")
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    setPlatform(platform);
    renderWithProviders(<ReminderDropdown pageId="p1" />);
    const bell = screen.getByLabelText("Page reminders");
    await waitFor(() => expect(bell).toHaveAttribute("title"));

    fireEvent.focus(window);

    await waitFor(() => expect(bell).not.toHaveAttribute("title"));
    openMenu();
    await screen.findByRole("menuitemcheckbox", { name: /10 minutes before/ });
    expect(screen.queryByText("Notifications blocked by your system")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Open System Settings" })
    ).not.toBeInTheDocument();
  });
});
