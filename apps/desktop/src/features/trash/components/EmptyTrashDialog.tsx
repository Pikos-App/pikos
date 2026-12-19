import { ConfirmDialog } from "@/components/ui/confirm-dialog";

/** The one question before the whole trash goes, asked the same from the Trash view's button and the
 *  sidebar's menu. */
export function EmptyTrashDialog({
  busy,
  error = null,
  keepsSyncedPages,
  onConfirm,
  onOpenChange,
  open,
}: {
  busy: boolean;
  /** Why the last try failed, shown in the question so it can be tried again or cancelled. */
  error?: string | null;
  /** Some pages stay because a connected calendar still owns them, and the question says so. */
  keepsSyncedPages: boolean;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  return (
    <ConfirmDialog
      action={{ label: "Empty trash", onSelect: onConfirm, tone: "destructive" }}
      busy={busy}
      description={
        <>
          {keepsSyncedPages
            ? "Every page in the trash will be gone for good, except the ones a connected calendar still owns. Those stay so the calendar can’t put them back."
            : "Every page in the trash will be gone for good. This cannot be undone."}
          {error && (
            <span className="mt-2 block text-destructive" role="alert">
              {error}
            </span>
          )}
        </>
      }
      onOpenChange={onOpenChange}
      open={open}
      title="Empty the trash?"
    />
  );
}
