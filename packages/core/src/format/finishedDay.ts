import { isAllDayIso, parseLocalISO } from "../utils/dates";
import { formatCompactTime } from "./pageDateLabel";

/** The first open page of tomorrow, and how many tomorrow holds in all. */
export interface TomorrowStart {
  title: string;
  start: string;
  total: number;
}

/**
 * The lines under "All done for today": what the day added up to, then what tomorrow starts with.
 * With nothing tomorrow the second line is null rather than saying so, since "nothing tomorrow"
 * reads as a warning on a day that just ended well.
 */
export function finishedDayLines(
  finished: number,
  tomorrow: TomorrowStart | null
): { finished: string; tomorrow: string | null } {
  const pages = finished === 1 ? "1 page" : `${finished} pages`;
  const finishedLine = `You finished ${pages}.`;
  if (!tomorrow || tomorrow.total === 0) return { finished: finishedLine, tomorrow: null };

  const title = tomorrow.title || "Untitled";
  const time = isAllDayIso(tomorrow.start)
    ? ""
    : ` at ${formatCompactTime(parseLocalISO(tomorrow.start))}`;
  const more = tomorrow.total > 1 ? `, and ${tomorrow.total - 1} more` : "";

  return { finished: finishedLine, tomorrow: `Tomorrow starts with ${title}${time}${more}.` };
}
