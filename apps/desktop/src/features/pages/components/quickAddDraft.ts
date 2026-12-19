import type { PagePriority } from "@pikos/core";

/** What Quick Add held when it was closed without adding: the words, and each chip set by hand. */
export interface QuickAddDraft {
  text: string;
  pickedSchedule: { start: string | null; end: string | null } | null;
  /** Each is null when the chip was left to the words. */
  priority: PagePriority | null;
  folderId: { value: string | null } | null;
  rrule: { value: string | null } | null;
  manualTags: string[];
}

/** How long closed words wait for Quick Add to open again: long enough to undo a reflex Escape,
 *  short enough that an old thought doesn't greet the next, unrelated page. */
export const DRAFT_KEPT_MS = 5 * 60_000;

/**
 * Held in memory only, never on disk, so a draft never outlives the window: words someone closed
 * shouldn't come back after a relaunch, when they no longer remember typing them.
 */
let kept: { draft: QuickAddDraft; at: number } | null = null;

/** Closed without adding: keep what it held, or forget an earlier draft when it held nothing. */
export function keepQuickAddDraft(draft: QuickAddDraft, now = Date.now()): void {
  const isEmpty = draft.text.trim() === "";
  kept = isEmpty ? null : { at: now, draft };
}

export function forgetQuickAddDraft(): void {
  kept = null;
}

/** The draft to open with, if one was closed recently enough. */
export function recentQuickAddDraft(now = Date.now()): QuickAddDraft | null {
  if (!kept) return null;

  const isStale = now - kept.at > DRAFT_KEPT_MS;
  return isStale ? null : kept.draft;
}
