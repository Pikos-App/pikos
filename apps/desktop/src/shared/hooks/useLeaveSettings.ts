import { useCalendarDate } from "@/shared/context/CalendarDateContext";
import { useCalendarSettings } from "@/shared/context/CalendarSettingsContext";
import { type ActiveViewId, useUI } from "@/shared/context/UIContext";

/** Closes Settings onto what was just brought in. */
export function useLeaveSettings() {
  const { setActiveViewId, setPageListDrawerOpen, setRightPanel, setSettingsOpen } = useUI();
  const { setReferenceDate } = useCalendarDate();
  const { setViewMode } = useCalendarSettings();

  function toThisWeek() {
    setReferenceDate(new Date());
    setViewMode("time");
    setRightPanel("calendar");
    setSettingsOpen(false);
  }

  function toView(viewId: ActiveViewId) {
    setActiveViewId(viewId);
    // In a window too narrow for the list, the drawer is the only place it shows.
    setPageListDrawerOpen(true);
    setSettingsOpen(false);
  }

  return { toThisWeek, toView };
}
