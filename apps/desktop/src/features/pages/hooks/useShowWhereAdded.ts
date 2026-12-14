import type { Page } from "@pikos/core";
import {
  dateKey,
  datesNewPageToday,
  formatCompactTime,
  formatDateOnly,
  isTimedIso,
  localToday,
  parseLocalISO,
  upcomingDayLabel,
} from "@pikos/core";
import { useEffect, useRef } from "react";

import { useUI } from "@/shared/context/UIContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useCalendarDays } from "@/shared/hooks/useCalendarDays";
import { useShowInCalendar } from "@/shared/hooks/useShowInCalendar";

export interface Added {
  /** The first page the line made, on the date it was given. */
  page: Page;
  count: number;
}

/** "tomorrow", "Thu, Dec 17, 3:00pm". */
function dayAndTime(start: string): string {
  const label = upcomingDayLabel(dateKey(start), localToday());
  const isRelative = label === "Today" || label === "Tomorrow";
  const day = isRelative ? label.toLowerCase() : label;

  return isTimedIso(start) ? `${day}, ${formatCompactTime(parseLocalISO(start))}` : day;
}

/**
 * Shows where a page just added with a date landed: its block is marked when the calendar is on
 * that day, and otherwise a notice names the day. Call it from a component that stays mounted,
 * since the notice outlives the dialog.
 */
export function useShowWhereAdded() {
  const { activeViewId, flashPageBlock, rightPanel } = useUI();
  const { days } = useCalendarDays();
  const { showNoticeWithAction } = useUndoDelete();
  const showInCalendar = useShowInCalendar();

  // The notice's button is pressed seconds later, when another page or panel may be open.
  const latestShowInCalendar = useRef(showInCalendar);
  useEffect(() => {
    latestShowInCalendar.current = showInCalendar;
  });

  /** False when the calendar isn't showing that day. */
  function markInCalendar({ page }: Added): boolean {
    if (!page.scheduledStart || rightPanel !== "calendar") return false;

    const day = dateKey(page.scheduledStart);
    const isDayShown = days.some((shown) => formatDateOnly(shown) === day);
    if (isDayShown) flashPageBlock(page.id);

    return isDayShown;
  }

  function showWhereAdded(added: Added) {
    const isMarked = markInCalendar(added);
    const { count, page } = added;
    const start = page.scheduledStart;
    if (isMarked || !start) return;

    // Today gives every line its own day, so naming it would answer each one typed there.
    const isListsOwnDay = datesNewPageToday(activeViewId) && start === localToday();
    if (isListsOwnDay) return;

    const when = dayAndTime(start);
    const label = count === 1 ? `Added for ${when}` : `Added ${count} pages, the first for ${when}`;
    showNoticeWithAction(label, {
      label: "View",
      onClick: () => latestShowInCalendar.current(page.id, start),
    });
  }

  return { markInCalendar, showWhereAdded };
}
