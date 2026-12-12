import { STORAGE_KEYS } from "@/shared/constants/storage";
import { getKeyValueStore } from "@/shared/kv";

/**
 * The keys Settings shows a control for. Window layout, the open page and the sort modes are left
 * standing, as the phone's reset leaves its own view state.
 */
const PREFERENCE_KEYS = [
  STORAGE_KEYS.autoUpdateEnabled,
  STORAGE_KEYS.calendarDayCount,
  STORAGE_KEYS.calendarDensity,
  STORAGE_KEYS.calendarTextSize,
  STORAGE_KEYS.defaultFolderId,
  STORAGE_KEYS.defaultReminderMinutes,
  STORAGE_KEYS.editorFontSize,
  STORAGE_KEYS.interfaceTextScale,
  STORAGE_KEYS.lineWidth,
  STORAGE_KEYS.listDensity,
  STORAGE_KEYS.notificationsEnabled,
  STORAGE_KEYS.overdueAlerts,
  STORAGE_KEYS.quietHoursEnabled,
  STORAGE_KEYS.quietHoursEnd,
  STORAGE_KEYS.quietHoursStart,
  STORAGE_KEYS.summaryTime,
  STORAGE_KEYS.theme,
  STORAGE_KEYS.weekStart,
] as const;

/** Reloads rather than calling each setter, since the defaults live in the contexts that read them. */
export function resetPreferences(): void {
  const kv = getKeyValueStore();

  for (const key of PREFERENCE_KEYS) kv.removeItem(key);

  window.location.reload();
}
