import type { CalendarBlock, PageSummary } from "@pikos/core";
import { dateKey } from "@pikos/core";

/**
 * For each done copy of a series, the key its occurrence's block had while it was open. Ticking
 * swaps the open block for a done copy with an id of its own in the same update, so keyed this way
 * the block stays the same element and only redraws done. A series made in Pikos is ticked on its
 * head, keyed by the series id; a calendar's series is ticked on the occurrence, keyed by its date.
 */
export function occurrenceKeys(pages: PageSummary[]): Map<string, string> {
  const keys = new Map<string, string>();
  for (const page of pages) {
    if ("originalDate" in page) continue;
    for (const [date, cloneId] of Object.entries(page.completedOccurrences ?? {})) {
      keys.set(cloneId, page.syncState ? `${page.id}:${dateKey(date)}` : page.id);
    }
  }
  return keys;
}

/** A virtual or a moved synced occurrence shares its series' id, so it is told apart by its date. */
export function blockKey(page: PageSummary): string {
  const occDate = (page as { originalDate?: string }).originalDate;

  return occDate ? `${page.id}:${occDate}` : page.id;
}

/**
 * A React key for each of a day's blocks: its `blockKey`, but a done copy takes its occurrence's
 * key unless a block already holds it, and then keeps its own id.
 */
export function blockKeys(
  blocks: readonly Pick<CalendarBlock, "page">[],
  occurrences: Map<string, string>
): string[] {
  const own = blocks.map(({ page }) => blockKey(page));
  const taken = new Set(own);
  return blocks.map(({ page }, i) => {
    const occurrence = occurrences.get(page.id);
    if (!occurrence || taken.has(occurrence)) return own[i]!;
    taken.add(occurrence);
    return occurrence;
  });
}
