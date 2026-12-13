import {
  dateKey,
  formatCompactTime,
  isTimedIso,
  localToday,
  parseLocalISO,
  upcomingDayLabel,
} from "@pikos/core";

import { quoteTitle } from "@/shared/utils/quoteTitle";

export interface MovedDate {
  /** Where it was; absent for a page that had no date. */
  from?: string | undefined;
  start: string;
  end?: string | undefined;
}

/** A day as a notice says it mid-sentence: "today", "tomorrow", "Fri, Sep 18". */
export function dayInSentence(day: string, today: string = localToday()): string {
  const label = upcomingDayLabel(day, today);
  const isRelative = label === "Today" || label === "Tomorrow";

  return isRelative ? label.toLowerCase() : label;
}

/** Only what changed: the day, the time, or both as "Fri, Sep 18, 3:00pm". */
function placeOf(to: string, from: string | undefined, today: string): string {
  const day = dayInSentence(dateKey(to), today);
  if (!isTimedIso(to)) return day;

  const time = formatCompactTime(parseLocalISO(to));
  if (!from) return `${day}, ${time}`;

  const isSameDay = dateKey(from) === dateKey(to);
  if (isSameDay) return time;

  const isSameTime = from.slice(10) === to.slice(10);
  return isSameTime ? day : `${day}, ${time}`;
}

/** A block dragged by its end keeps its start, so calling that a move would be wrong. */
function onlyEndChanged({ from, start }: MovedDate): boolean {
  return from === start;
}

/** What follows the page's name in a notice: "moved to Fri, Sep 18", "now ends at 4:30pm". */
export function movedWords(move: MovedDate, today: string = localToday()): string {
  const { end, from, start } = move;
  if (!onlyEndChanged(move)) return `moved to ${placeOf(start, from, today)}`;
  if (!end) return isTimedIso(start) ? "no longer has an end time" : "now lasts one day";

  const isLaterToday = isTimedIso(end) && dateKey(end) === dateKey(start);
  const place = isLaterToday
    ? `at ${formatCompactTime(parseLocalISO(end))}`
    : placeOf(end, undefined, today);

  return `now ends ${place}`;
}

export function oneDateNotice(title: string, move: MovedDate): string {
  return `This date of ${quoteTitle(title)} ${movedWords(move)}`;
}

export function followingNotice(title: string, move: MovedDate): string {
  return `${quoteTitle(title)} ${onlyEndChanged(move) ? "changed" : "moved"} from this date on`;
}

export function everyDateNotice(title: string, move: MovedDate): string {
  return `Every date of ${quoteTitle(title)} ${onlyEndChanged(move) ? "changed" : "moved"}`;
}
