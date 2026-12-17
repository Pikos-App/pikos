// It occupies the page-list column rather than a dialog: the trash is a place you look through, and
// restoring several pages one at a time is the normal case, which a modal turns into repeated reopenings.
//
// A page whose calendar still owns it can't be destroyed here: its row carries the tombstone that stops
// the next sync pass re-creating the event, so "Delete forever" is offered but disabled, and the row says
// why. Restoring it hands it back to the calendar, which takes back its title, time and folder (the
// bargain the Calendar Sync panel names when a calendar is turned back on), so that one asks first.

import type { TrashedPage } from "@pikos/core";
import { RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/shared/components/EmptyState";
import { LIST_ROW_BOX, LIST_ROW_PADDING, LIST_ROW_SLOT } from "@/shared/components/listRow";
import { ViewTitle } from "@/shared/components/ViewTitle";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";
import { useNow } from "@/shared/hooks/useNow";
import { TITLE_BAR_ROW, useWindowButtonsOverlay } from "@/shared/hooks/useWindowButtonsOverlay";

import { TRASH_RETENTION_DAYS } from "../constants";
import { useTrash } from "../hooks/useTrash";
import { deletedAgoLabel } from "../utils/deletedAgo";

/** Why a mirror cannot be destroyed from here, in the words the CLI's
 *  `delete --hard` already uses for the same refusal. */
/** Red marks the words of an action that destroys; only the confirmation that follows is filled red. */
const DESTRUCTIVE_WORDS = "text-overdue hover:text-overdue";

const SYNCED_CANNOT_DESTROY =
  "This event comes from a connected calendar. Delete it there, or disconnect the calendar first.";

function TrashRow({
  entry,
  now,
  onDeleteForever,
  onRestore,
}: {
  entry: TrashedPage;
  now: Date;
  onRestore: () => void;
  onDeleteForever: () => void;
}) {
  const title = entry.title || "Untitled";
  const { density } = useInterfaceSettings();

  return (
    <li className={LIST_ROW_SLOT}>
      <div className={cn(LIST_ROW_BOX, LIST_ROW_PADDING[density])}>
        <p className="type-body truncate font-medium! text-foreground">{title}</p>
        <p className="mt-[calc(2px*var(--ui-text-scale,1))] flex flex-wrap items-center gap-x-1.5 text-sm text-subtle">
          <span>{entry.folderName ?? "Inbox"}</span>
          <span aria-hidden>·</span>
          <span>{deletedAgoLabel(entry.deletedAt, now)}</span>
          {entry.isSynced && (
            <span className="rounded-sm bg-surface-hover px-1 text-text-tertiary">Synced</span>
          )}
        </p>
        {/* Under the row rather than beside it: the column is narrow and
            user-resizable, and side-by-side buttons crowd the title out first. */}
        <div className="mt-[calc(8px*var(--ui-text-scale,1))] flex gap-[calc(6px*var(--ui-text-scale,1))]">
          <Button aria-label={`Restore ${title}`} onClick={onRestore}>
            <RotateCcw />
            Restore
          </Button>
          <Button
            aria-label={`Delete ${title} forever`}
            className={DESTRUCTIVE_WORDS}
            disabled={entry.isSynced}
            onClick={onDeleteForever}
            title={entry.isSynced ? SYNCED_CANNOT_DESTROY : undefined}
            variant="ghost"
          >
            <Trash2 />
            Delete forever
          </Button>
        </div>
      </div>
    </li>
  );
}

export function TrashPanel({
  onResizeStart,
  width,
}: {
  onResizeStart: (e: React.MouseEvent) => void;
  width: number;
}) {
  const { deleteForever, emptyTrash, entries, error, loading, restore } = useTrash(true);
  const now = useNow();
  const windowButtonsOverlay = useWindowButtonsOverlay();

  // Each pending confirmation holds the row it was raised for, so the panel can name it and dismissing one can't act on another.
  const [pendingDelete, setPendingDelete] = useState<TrashedPage | null>(null);
  const [pendingRestore, setPendingRestore] = useState<TrashedPage | null>(null);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<unknown>, done: () => void) {
    setBusy(true);
    await work();
    setBusy(false);
    done();
  }

  function onRestore(entry: TrashedPage) {
    // A native page comes back as it was, so asking would be noise. A mirror
    // hands control back to its calendar, which is a change to the page.
    if (entry.isSynced) setPendingRestore(entry);
    else void restore(entry.id);
  }

  return (
    <div
      className="relative flex h-full shrink-0 flex-col border-r border-border-hairline bg-surface-content"
      style={{ width }}
    >
      <div
        className={cn(TITLE_BAR_ROW, "flex shrink-0 items-center justify-end px-3")}
        data-tauri-drag-region={windowButtonsOverlay || undefined}
      >
        <Button
          className={DESTRUCTIVE_WORDS}
          disabled={entries.length === 0 || busy}
          onClick={() => setEmptyOpen(true)}
        >
          Empty trash
        </Button>
      </div>
      <ViewTitle
        subtitle={`Pages are removed permanently after ${TRASH_RETENTION_DAYS} days.`}
        title="Trash"
      />

      {error !== null && (
        <p className="type-body-sm px-3 pb-2 text-destructive" role="alert">
          {error}
        </p>
      )}

      {entries.length === 0 ? (
        <EmptyState icon={Trash2} message={loading ? "Loading…" : "Nothing deleted"}>
          {!loading && <p>Deleted pages appear here for {TRASH_RETENTION_DAYS} days.</p>}
        </EmptyState>
      ) : (
        <ul aria-label="Deleted pages" className="flex flex-col overflow-y-auto">
          {entries.map((entry) => (
            <TrashRow
              entry={entry}
              key={entry.id}
              now={now}
              onDeleteForever={() => setPendingDelete(entry)}
              onRestore={() => onRestore(entry)}
            />
          ))}
        </ul>
      )}

      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- pointer-only resize, kbd control deferred to the post-launch a11y backlog */}
      <div
        aria-label="Resize page list"
        aria-orientation="vertical"
        className="absolute top-0 right-0 h-full w-px cursor-col-resize border-r border-border-hairline transition-[width,background-color,border-color] duration-[var(--transition-fast)] hover:w-[3px] hover:border-r-0 hover:bg-border/40 data-[dragging]:w-[3px] data-[dragging]:border-r-0 data-[dragging]:bg-border/60"
        onMouseDown={onResizeStart}
        role="separator"
      />

      <ConfirmDialog
        busy={busy}
        confirmLabel="Delete forever"
        description={`“${pendingDelete?.title || "Untitled"}” will be gone for good. This cannot be undone.`}
        onConfirm={() => {
          const id = pendingDelete?.id;
          if (id)
            void run(
              () => deleteForever(id),
              () => setPendingDelete(null)
            );
        }}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        open={pendingDelete !== null}
        title="Delete this page forever?"
        variant="destructive"
      />

      <ConfirmDialog
        busy={busy}
        confirmLabel="Restore"
        description="Restoring gives this page back to its calendar, which takes back its title, time, and folder. Anything you wrote on it stays."
        onConfirm={() => {
          const id = pendingRestore?.id;
          if (id)
            void run(
              () => restore(id),
              () => setPendingRestore(null)
            );
        }}
        onOpenChange={(open) => !open && setPendingRestore(null)}
        open={pendingRestore !== null}
        title={`Restore “${pendingRestore?.title || "Untitled"}”?`}
      />

      <ConfirmDialog
        busy={busy}
        confirmLabel="Empty trash"
        description={
          entries.some((e) => e.isSynced)
            ? "Every page in the trash will be gone for good, except the ones a connected calendar still owns. Those stay so the calendar can't put them back."
            : "Every page in the trash will be gone for good. This cannot be undone."
        }
        onConfirm={() => void run(emptyTrash, () => setEmptyOpen(false))}
        onOpenChange={setEmptyOpen}
        open={emptyOpen}
        title="Empty the trash?"
        variant="destructive"
      />
    </div>
  );
}
