import { NoopPlatformAdapter } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { STORAGE_KEYS } from "@/shared/constants/storage";
import { setPlatform } from "@/shared/platform";
import { renderWithProviders } from "@/test/renderWithProviders";

import { NotificationSettings } from "./NotificationSettings";

const os = vi.hoisted(() => ({ isMac: true }));

vi.mock("@/shared/constants/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/constants/platform")>()),
  get IS_MACOS() {
    return os.isMac;
  },
}));

const listNotificationHistory = vi.spyOn(MockStorageAdapter.prototype, "listNotificationHistory");

afterEach(() => {
  cleanup();
  listNotificationHistory.mockReset();
  setPlatform(null);
  localStorage.clear();
  os.isMac = true;
});

describe("NotificationSettings history", () => {
  // qa: NOTIF-08:4
  it("refresh shows a notification the scheduler logged after the panel opened", async () => {
    listNotificationHistory.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        action: null,
        firedAt: "2026-05-25 08:50:00",
        id: "n1",
        kind: "reminder",
        pageId: "p1",
        pageTitle: "Standup",
        scheduleId: "s1#10",
      },
    ]);
    renderWithProviders(<NotificationSettings />);
    expect(await screen.findByText(/Nothing yet/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Refresh recent reminders" }));

    expect(await screen.findByRole("button", { name: "Standup" })).toBeInTheDocument();
  });
});

describe("NotificationSettings permission", () => {
  // qa: NOTIF-09
  it("offers a request when the system blocks notifications, and a retry when the request fails", async () => {
    listNotificationHistory.mockResolvedValue([]);
    const platform = new NoopPlatformAdapter();
    vi.spyOn(platform, "checkNotificationPermission").mockResolvedValue(false);
    vi.spyOn(platform, "requestNotificationPermission")
      .mockRejectedValueOnce(new Error("the shell refused"))
      .mockResolvedValueOnce(true);
    setPlatform(platform);
    renderWithProviders(<NotificationSettings />);

    expect(await screen.findByText("Notifications blocked by your system")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open System Settings" }));

    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() =>
      expect(screen.queryByText("Notifications blocked by your system")).not.toBeInTheDocument()
    );
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("asks the system when notifications or the daily summary are turned on, though the check reads allowed", async () => {
    listNotificationHistory.mockResolvedValue([]);
    const platform = new NoopPlatformAdapter();
    vi.spyOn(platform, "checkNotificationPermission").mockResolvedValue(true);
    const request = vi.spyOn(platform, "requestNotificationPermission").mockResolvedValue(true);
    setPlatform(platform);
    renderWithProviders(<NotificationSettings />);
    await screen.findByText(/Nothing yet/);
    const enable = screen.getByRole("switch", { name: "Send reminders" });
    const summary = screen.getByRole("switch", { name: "Daily summary" });

    fireEvent.click(enable);
    fireEvent.click(enable);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    fireEvent.click(summary);
    fireEvent.click(summary);

    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  });

  it("shows the blocked banner when the window comes back after notifications were turned off", async () => {
    listNotificationHistory.mockResolvedValue([]);
    const platform = new NoopPlatformAdapter();
    vi.spyOn(platform, "checkNotificationPermission")
      .mockResolvedValueOnce(true)
      .mockResolvedValue(false);
    setPlatform(platform);
    renderWithProviders(<NotificationSettings />);
    await screen.findByText(/Nothing yet/);
    expect(screen.queryByText("Notifications blocked by your system")).not.toBeInTheDocument();

    fireEvent.focus(window);

    expect(await screen.findByText("Notifications blocked by your system")).toBeInTheDocument();
  });
});

describe("NotificationSettings daily summary", () => {
  it("offers the time it's sent at only while the summary is on", async () => {
    listNotificationHistory.mockResolvedValue([]);
    renderWithProviders(<NotificationSettings />);
    await screen.findByText(/Nothing yet/);
    expect(screen.getByText("Send at")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Daily summary" }));

    await waitFor(() => expect(screen.queryByText("Send at")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /^Daily summary time:/ })).toBeNull();
  });
});

describe("NotificationSettings quiet hours", () => {
  async function openReminders() {
    listNotificationHistory.mockResolvedValue([]);
    renderWithProviders(<NotificationSettings />);
    await screen.findByText(/Nothing yet/);
  }

  // qa: NOTIF-18:2
  it("aren't offered on the Mac, where a Focus does the same", async () => {
    await openReminders();

    expect(screen.queryByRole("switch", { name: "Quiet hours" })).toBeNull();
  });

  // qa: NOTIF-18:2
  it("stay on the Mac for someone using them, and can be turned off and back on", async () => {
    localStorage.setItem(STORAGE_KEYS.quietHoursEnabled, "true");
    localStorage.setItem(STORAGE_KEYS.quietHoursStart, '"21:00"');
    await openReminders();
    const quietHours = screen.getByRole("switch", { name: "Quiet hours" });
    expect(quietHours).toBeChecked();
    expect(screen.getByRole("button", { name: /^Quiet hours start: 9/ })).toBeInTheDocument();

    fireEvent.click(quietHours);
    expect(quietHours).not.toBeChecked();
    fireEvent.click(quietHours);

    expect(quietHours).toBeChecked();
  });

  it("are offered on Linux, which has no Focus", async () => {
    os.isMac = false;
    await openReminders();

    expect(screen.getByRole("switch", { name: "Quiet hours" })).not.toBeChecked();
  });
});
