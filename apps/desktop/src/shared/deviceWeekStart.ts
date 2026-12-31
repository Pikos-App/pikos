import { invokeCommand } from "./adapters/command";

const NS_CALENDAR_SUNDAY = 1;

let firstDay: 0 | 1 | null = null;

/** The system's first day of the week, 0 for Sunday and 1 for Monday, or null when it wasn't read.
 *  Only those two are offered, so any other day is Monday. */
export function deviceWeekStart(): 0 | 1 | null {
  return firstDay;
}

/**
 * Reads First day of week from System Settings. macOS is asked, not `Intl`: the webview knows only
 * the language's usual week. Read once, so a change to the setting shows at the next launch.
 */
export async function followDeviceWeekStart(): Promise<void> {
  try {
    const weekday = await invokeCommand<number | null>("system_first_weekday");

    if (weekday === null) firstDay = null;
    else firstDay = weekday === NS_CALENDAR_SUNDAY ? 0 : 1;
    // eslint-disable-next-line pikos/no-silent-catch -- invokeCommand has logged it, and the language's usual week beats an app that never opens
  } catch {
    firstDay = null;
  }
}
