import { NoopPlatformAdapter } from "@pikos/core";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PropertyChipContext } from "@/shared/components/propertyChip";
import { setPlatform } from "@/shared/platform";
import { renderWithProviders } from "@/test/renderWithProviders";

import { reminderChipName, ReminderDropdown } from "./ReminderDropdown";

afterEach(() => {
  cleanup();
  setPlatform(null);
});

function openMenu() {
  fireEvent.pointerDown(screen.getByRole("button", { name: /^Reminder:/ }), {
    button: 0,
    ctrlKey: false,
  });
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
      expect(screen.getByRole("button", { name: /^Reminder:/ })).toHaveAttribute(
        "title",
        "Won’t ring: notifications blocked by your system"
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
    const bell = screen.getByRole("button", { name: /^Reminder:/ });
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

describe("the reminder chip", () => {
  it("names the reminder that will ring and shows only the bell", async () => {
    setPlatform(new NoopPlatformAdapter());
    renderWithProviders(
      <PropertyChipContext.Provider value>
        <ReminderDropdown pageId="p1" />
      </PropertyChipContext.Provider>
    );

    const chip = await screen.findByRole("button", { name: "Reminder: 10 minutes before" });
    expect(chip.textContent).toBe("");
  });

  it("reads every reminder, earliest first", () => {
    expect(reminderChipName([60, 10])).toBe("Reminder: 10 minutes before, 1 hour before");
    expect(reminderChipName([])).toBe("Reminder: None");
  });
});

describe("the reminder menu's way back to the default", () => {
  it("shows for a timed page set to None", async () => {
    setPlatform(new NoopPlatformAdapter());
    renderWithProviders(<ReminderDropdown pageId="p1" />);
    openMenu();
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "None" }));
    await screen.findByRole("button", { name: "Reminder: None" });

    openMenu();

    expect(await screen.findByRole("menuitem", { name: "Reset to default" })).toBeInTheDocument();
  });

  it("is absent on an all-day page, whose one reminder turns off by itself", async () => {
    setPlatform(new NoopPlatformAdapter());
    renderWithProviders(<ReminderDropdown allDay pageId="p1" />);
    openMenu();
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Day before at 9:00" }));
    await screen.findByRole("button", { name: "Reminder: Day before at 9:00" });

    openMenu();
    const dayBefore = await screen.findByRole("menuitemcheckbox", { name: "Day before at 9:00" });
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();
    fireEvent.click(dayBefore);

    expect(await screen.findByRole("button", { name: "Reminder: None" })).toBeInTheDocument();
  });
});
