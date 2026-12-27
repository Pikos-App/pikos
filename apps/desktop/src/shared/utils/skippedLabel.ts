import type { PageSummary } from "@pikos/core";

import { quoteTitle } from "./quoteTitle";

/** What the notice says after a skip: "Skipped “Write proposal”", or how many dates of a series. */
export function skippedLabel(page: PageSummary, dates = 1): string {
  const name = quoteTitle(page.title);

  return dates === 1 ? `Skipped ${name}` : `Skipped ${dates} dates of ${name}`;
}
