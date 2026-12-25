import {
  buildPageListRows,
  type BuildPageListRowsInput,
  groupTodayPages,
  groupUpcomingPages,
  type PageSummary,
  type VirtualRow,
} from "@pikos/core";

import type { CachedList } from "@/shared/viewCache/cachedList";

type Input = Pick<
  BuildPageListRowsInput,
  | "completedCollapsed"
  | "completedHasMore"
  | "completedPages"
  | "isTodayView"
  | "overdueCollapsed"
  | "visiblePages"
> & { cached: CachedList | null; isUpcomingView: boolean; now: Date };

interface PageListRows {
  /** Every page row, in the order drawn. */
  navigable: PageSummary[];
  overdue: PageSummary[];
  pageToRowIndex: Map<string, number>;
  rowKey: (index: number) => string;
  rows: VirtualRow[];
}

/**
 * The page list's rows, rebuilt only when what they show changes. The React Compiler does that
 * here and skips `PageListPanel`, whose virtualizer it can't compile: built there, a list of
 * 200,000 pages would be rebuilt, and laid out again for its new `rowKey`, on every scroll.
 * The directive is what opts it in: unasked, the compiler takes only a function that calls a hook.
 */
export function usePageListRows({
  cached,
  completedCollapsed,
  completedHasMore,
  completedPages,
  isTodayView,
  isUpcomingView,
  now,
  overdueCollapsed,
  visiblePages,
}: Input): PageListRows {
  "use memo";

  const { overdue, today } = isTodayView
    ? groupTodayPages(visiblePages, now)
    : { overdue: [], today: [] };

  const { pageToRowIndex, rows } = buildPageListRows({
    completedCollapsed,
    completedHasMore,
    completedPages,
    daySections: isUpcomingView ? groupUpcomingPages(visiblePages) : [],
    isTodayView,
    overdue,
    overdueCollapsed,
    today,
    visiblePages,
    ...(cached
      ? {
          loading: cached.loading,
          sections: cached.sections.map((section) =>
            section.key === "overdue" && section.header
              ? { ...section, header: { ...section.header, collapsed: overdueCollapsed } }
              : section
          ),
        }
      : {}),
  });

  return {
    navigable: rows.flatMap((row) => (row.type === "page" ? [row.page] : [])),
    overdue,
    pageToRowIndex,
    rowKey: (index) => rows[index]?.key ?? String(index),
    rows,
  };
}
