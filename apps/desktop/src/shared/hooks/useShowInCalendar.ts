import { isTimedIso, parseLocalISO } from "@pikos/core";

import { useCalendarDate } from "@/shared/context/CalendarDateContext";
import { useUI } from "@/shared/context/UIContext";

/** Opens the calendar where a page's block is drawn, and marks the block. `start` is in the
 *  viewer's zone, which is the one the grid draws in. */
export function useShowInCalendar() {
  const { flashPageBlock, requestCalendarScroll, setRightPanel } = useUI();
  const { setReferenceDate } = useCalendarDate();

  return function showInCalendar(pageId: string, start: string) {
    const startDate = parseLocalISO(start);
    setReferenceDate(startDate);

    if (isTimedIso(start)) {
      const pageHour = startDate.getHours() + startDate.getMinutes() / 60;
      requestCalendarScroll(Math.max(0, pageHour - 1));
    }

    setRightPanel("calendar");
    flashPageBlock(pageId);
  };
}
