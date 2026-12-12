import { setClockIs24Hour } from "@pikos/core";

import { invokeCommand } from "./adapters/command";

/**
 * Writes times in the device's own 12- or 24-hour clock. macOS is asked, not `Intl`: the webview
 * follows the region's usual clock and never sees the 24-hour switch in System Settings. Read
 * once, so a change to the setting shows at the next launch.
 */
export async function followDeviceClock(): Promise<void> {
  try {
    setClockIs24Hour(await invokeCommand<boolean>("uses_24_hour_clock"));
    // eslint-disable-next-line pikos/no-silent-catch -- invokeCommand has logged it, and a 12-hour clock beats an app that never opens
  } catch {
    setClockIs24Hour(false);
  }
}
