import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useRecurringGapDialog } from "@/shared/context/RecurringGapDialogContext";

import { usePageListContext } from "../PageListContext";

/** Asks a series' Delete "this date or all of them", for the row menu and the shortcuts alike. */
export function SeriesDeleteDialog() {
  const { deletingSeries, dismissSeriesDelete, handleDeleteRequest } = usePageListContext();
  const { deleteDate } = useRecurringGapDialog();

  return (
    <ConfirmDialog
      action={{
        label: "Delete this date",
        onSelect: () => {
          dismissSeriesDelete();
          if (deletingSeries) deleteDate(deletingSeries);
        },
        tone: "destructive",
      }}
      alternatives={[
        {
          label: "Delete all dates",
          onSelect: () => {
            dismissSeriesDelete();
            if (deletingSeries) handleDeleteRequest(deletingSeries);
          },
        },
      ]}
      description="It repeats. Delete just this date, or every date it has left."
      onOpenChange={(open) => {
        if (!open) dismissSeriesDelete();
      }}
      open={deletingSeries !== null}
      title={`Delete “${deletingSeries?.title || "Untitled"}”?`}
    />
  );
}
