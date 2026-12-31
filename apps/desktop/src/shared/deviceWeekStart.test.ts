import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";

import { deviceWeekStart, followDeviceWeekStart } from "./deviceWeekStart";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("followDeviceWeekStart", () => {
  it.each([
    { day: "Sunday", expected: 0, weekday: 1 },
    { day: "Monday", expected: 1, weekday: 2 },
    { day: "Saturday, which isn't offered", expected: 1, weekday: 7 },
  ])("reads a week that starts on $day", async ({ expected, weekday }) => {
    vi.mocked(invoke).mockResolvedValue(weekday);

    await followDeviceWeekStart();

    expect(deviceWeekStart()).toBe(expected);
  });

  it("has no answer on a system without the setting", async () => {
    vi.mocked(invoke).mockResolvedValue(null);

    await followDeviceWeekStart();

    expect(deviceWeekStart()).toBeNull();
  });

  it("still opens, with no answer, when the setting can't be read", async () => {
    vi.mocked(invoke).mockRejectedValue("no such command");

    await followDeviceWeekStart();

    expect(deviceWeekStart()).toBeNull();
  });
});
