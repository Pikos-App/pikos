import type { PageStatus, PageSummary } from "@pikos/core";
import { nowLocalISO } from "@pikos/core";

import { usePages } from "@/shared/context/PagesContext";
import { useRecurringGapDialog } from "@/shared/context/RecurringGapDialogContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { captureListMotion } from "@/shared/motion/listMotion";
import { flipStatusLabel } from "@/shared/utils/flipStatusLabel";
import { skippedLabel } from "@/shared/utils/skippedLabel";

/**
 * The shared recurring-aware status toggle, centralised so a change to how a completion is
 * dispatched can't half-land across call sites. A plain page's flip offers Undo, which puts back
 * the status and completion time it had.
 */
export function useRecurringStatusToggle(): (page: PageSummary, nextStatus: PageStatus) => void {
  const { maybeUncompleteRecurringClone, recurrenceRules, uncompleteRecurringOrFlip, updatePage } =
    usePages();
  const { requestComplete, requestSkip } = useRecurringGapDialog();
  const { requestUndoableAction } = useUndoDelete();

  return (page, nextStatus) => {
    captureListMotion(nextStatus === "done" ? { ticked: [page.id] } : {});
    if (maybeUncompleteRecurringClone(page, nextStatus)) return;
    if (recurrenceRules.some((r) => r.pageId === page.id)) {
      if (nextStatus === "done") requestComplete(page);
      else if (nextStatus === "skipped") requestSkip(page);
      else void uncompleteRecurringOrFlip(page.id);
      return;
    }

    const isReopening = nextStatus === "not_started";
    updatePage(page.id, {
      completedAt: isReopening ? null : nowLocalISO(),
      status: nextStatus,
    });

    const label =
      nextStatus === "skipped"
        ? skippedLabel(page)
        : flipStatusLabel(isReopening ? 0 : 1, isReopening ? 1 : 0);
    requestUndoableAction(`flip-status:${crypto.randomUUID()}`, label, () =>
      updatePage(page.id, { completedAt: page.completedAt ?? null, status: page.status })
    );
  };
}
