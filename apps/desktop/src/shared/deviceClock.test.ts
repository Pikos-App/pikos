import { formatClockTime, setClockIs24Hour } from "@pikos/core";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { followDeviceClock } from "./deviceClock";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

afterEach(() => setClockIs24Hour(false));

describe("followDeviceClock", () => {
  it("writes times in 24 hours when the device does", async () => {
    vi.mocked(invoke).mockResolvedValue(true);

    await followDeviceClock();

    expect(formatClockTime(15, 0)).toBe("15:00");
  });

  it("still opens, on a 12-hour clock, when the setting can't be read", async () => {
    vi.mocked(invoke).mockRejectedValue("no such command");

    await followDeviceClock();

    expect(formatClockTime(15, 0)).toBe("3:00pm");
  });
});
