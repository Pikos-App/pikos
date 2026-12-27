import type { PageSummary } from "../types";
import { dateKey, localToday } from "../utils/dates";

/** The actions a page's menu can offer, in the order a menu lists them. */
export type PageActionId =
  | "complete"
  | "skip"
  | "send-today"
  | "send-tomorrow"
  | "priority"
  | "next-week"
  | "pick-date"
  | "clear-date"
  | "move-to-folder"
  | "tags"
  | "repeat"
  | "stop-repeating"
  | "rename"
  | "delete";

/**
 * Why an action is withheld. `calendar-owned`: a calendar owns the title, date and
 * placement of its mirror, and the writer refuses all three. `no-date`: there is
 * nothing to clear. `repeats`: a series' date is its rule's, and sending it to a day
 * would move the rule's anchor. Today is offered on an overdue series all the same: it means
 * what the Overdue header's Move to today does: the page lands today and the series catches
 * up. No date stays offered on a series, since clearing it ends the repeat too. `not-repeating`:
 * there is no rule to stop. `several-pages`: the menu acts on a selection, and the
 * action names one page.
 *
 * The phone's menu answers the same way; `pageActions.cases.json` holds the answers
 * both are tested against for the actions the Rust core also answers.
 */
export type PageActionRefusal =
  | "calendar-owned"
  | "no-date"
  | "repeats"
  | "not-repeating"
  | "several-pages";

/** A refused action stays in the list, so a surface can explain a gap instead of dropping it. */
export type PageAction =
  | { id: PageActionId; offered: true }
  | { id: PageActionId; offered: false; reason: PageActionRefusal };

type PageActionFacts = Pick<PageSummary, "isRecurring" | "scheduleLocked" | "scheduledStart">;

function answer(id: PageActionId, reason: PageActionRefusal | null): PageAction {
  return reason === null ? { id, offered: true } : { id, offered: false, reason };
}

/**
 * Every page action, whether it is offered and, where it is not, why. What the UI
 * offers, not what the writer permits: the writer stays the enforcement point.
 * Delete, completion, skipping and priority are offered on every origin: a mirror can be
 * removed locally, and its status and priority are the user's, not the calendar's.
 * On a selection, Complete and Skip close every open page and leave closed ones as they are, as the
 * phone's select bar does; only one page's menu can say Reopen. Pick a date, Tags and Repeat open a
 * picker that shows one page's value, so they name one page too. Pick a date and
 * Repeat stay on a series of your own: they are how its date and its rule change.
 */
export function pageActions(
  page: PageActionFacts,
  actsOn = 1,
  today: string = localToday()
): PageAction[] {
  const owned = page.scheduleLocked ? "calendar-owned" : null;
  const several = actsOn > 1 ? "several-pages" : null;
  const sendToDay = owned ?? (page.isRecurring ? "repeats" : null);
  const isOverdue = page.scheduledStart ? dateKey(page.scheduledStart) < today : false;
  const sendToday = page.isRecurring && isOverdue ? owned : sendToDay;
  return [
    answer("complete", null),
    answer("skip", null),
    answer("send-today", sendToday),
    answer("send-tomorrow", sendToDay),
    answer("priority", null),
    answer("next-week", sendToDay),
    answer("pick-date", owned ?? several),
    answer("clear-date", owned ?? (page.scheduledStart ? null : "no-date")),
    answer("move-to-folder", owned),
    answer("tags", several),
    answer("repeat", owned ?? several),
    answer("stop-repeating", owned ?? (page.isRecurring ? several : "not-repeating")),
    answer("rename", owned ?? several),
    answer("delete", null),
  ];
}

/**
 * Whether Delete asks "this date or all of them" first. A series goes with every
 * date it has left, so it asks. A calendar's series doesn't: its dates are
 * upstream's. A selection doesn't either: one question can't name several pages.
 */
export function deleteAsksWhichDates(page: PageActionFacts, actsOn = 1): boolean {
  return actsOn === 1 && page.isRecurring && !page.scheduleLocked && Boolean(page.scheduledStart);
}
