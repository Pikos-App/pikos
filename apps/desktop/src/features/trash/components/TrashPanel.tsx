// It occupies the page-list column rather than a dialog: the trash is a place you look through, and
// restoring several pages one at a time is the normal case, which a modal turns into repeated reopenings.
//
// A row offers Restore as an icon and keeps Delete forever behind its More menu and its right-click
// menu, never beside Restore: a permanent delete next to the undo for a delete is the mis-click this
// screen exists to recover from. The phone's trash keeps the two apart for the same reason.
//
// A page whose calendar still owns it can't be destroyed here: its row carries the tombstone that stops
// the next sync pass re-creating the event, so "Delete forever…" is offered but dimmed, with the reason
// under it. Restoring it hands it back to the calendar, which takes back its title, time and folder (the
// bargain the Calendar Sync panel names when a calendar is turned back on), so that one asks first.

import type { TrashedPage } from "@pikos/core";
import { Ellipsis, RotateCcw, Trash2 } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/shared/components/EmptyState";
import { LIST_ROW_BOX, LIST_ROW_PADDING, LIST_ROW_SLOT } from "@/shared/components/listRow";
import { ICON_BUTTON_CLASS } from "@/shared/components/TooltipIconButton";
import { ViewTitle } from "@/shared/components/ViewTitle";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useNow } from "@/shared/hooks/useNow";
import { TITLE_BAR_ROW, useWindowButtonsOverlay } from "@/shared/hooks/useWindowButtonsOverlay";
import { quoteTitle } from "@/shared/utils/quoteTitle";

import { TRASH_RETENTION_DAYS } from "../constants";
import { useTrash } from "../hooks/useTrash";
import { deletedAgoLabel } from "../utils/deletedAgo";
import { EmptyTrashDialog } from "./EmptyTrashDialog";

/** Red marks the words of an action that destroys; only the confirmation that follows is filled red. */
const DESTRUCTIVE_WORDS = "text-overdue hover:text-overdue";

/** Why a mirror cannot be destroyed from here, in the words the CLI's
 *  `delete --hard` already uses for the same refusal. */
const SYNCED_CANNOT_DESTROY =
  "This event comes from a connected calendar. Delete it there, or disconnect the calendar first.";

/**
 * A row's icons show while the pointer is on it, the keyboard is in it, or one of its menus is
 * open. They sit over the end of the row rather than beside the text, so a long title keeps the
 * column's width at rest and fades out under them while they show. The fade is a mask on the text,
 * not a fill behind the icons, so it holds whatever the row's own ground is.
 */
const ROW_ACTIONS_CLASS = cn(
  "absolute top-1/2 right-[calc(6px*var(--ui-text-scale,1))] flex -translate-y-1/2 gap-[2px] opacity-0 transition-opacity",
  "group-hover/trash:opacity-100 group-has-[:focus-visible]/trash:opacity-100 group-data-[state=open]/trash:opacity-100 has-[[aria-expanded=true]]:opacity-100"
);

/** The text's fade under the icons: clear for the two 24pt icons and their inset, then 16pt of fade. */
const ROW_TEXT_CLASS = cn(
  "min-w-0 [--trash-fade:linear-gradient(to_left,transparent_calc(50px*var(--ui-text-scale,1)),#000_calc(66px*var(--ui-text-scale,1)))]",
  "group-hover/trash:[mask-image:var(--trash-fade)] group-has-[:focus-visible]/trash:[mask-image:var(--trash-fade)] group-data-[state=open]/trash:[mask-image:var(--trash-fade)] group-has-[[aria-expanded=true]]/trash:[mask-image:var(--trash-fade)]"
);

/** The reason under a dimmed item, set in from the item's text and wrapped, since a menu is narrow. */
const MENU_REASON_CLASS =
  "max-w-[calc(248px*var(--ui-text-scale,1))] pr-[calc(8px*var(--ui-text-scale,1))] pb-[calc(4px*var(--ui-text-scale,1))] pl-[calc(32px*var(--ui-text-scale,1))] text-sm text-text-tertiary select-none";

/** The control on a row that focus moves to once a neighbouring row has gone. */
type RowControl = "more" | "restore";

interface RowMenuItemProps {
  children: ReactNode;
  disabled?: boolean;
  onSelect?: () => void;
  variant?: "default" | "destructive";
  "aria-describedby"?: string | undefined;
}

/** The row's commands, the same in its More menu and its right-click menu. */
function TrashRowMenuItems({
  entry,
  Item,
  onDeleteForever,
  onRestore,
  Separator,
}: {
  entry: TrashedPage;
  Item: ComponentType<RowMenuItemProps>;
  Separator: ComponentType;
  onRestore: () => void;
  onDeleteForever: () => void;
}) {
  const reasonId = useId();

  return (
    <>
      <Item onSelect={onRestore}>
        <RotateCcw aria-hidden />
        Restore
      </Item>
      <Separator />
      <Item
        aria-describedby={entry.isSynced ? reasonId : undefined}
        disabled={entry.isSynced}
        onSelect={onDeleteForever}
        variant="destructive"
      >
        <Trash2 aria-hidden />
        Delete forever…
      </Item>
      {entry.isSynced && (
        <p className={MENU_REASON_CLASS} id={reasonId}>
          {SYNCED_CANNOT_DESTROY}
        </p>
      )}
    </>
  );
}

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
    <li className={LIST_ROW_SLOT} data-trash-entry={entry.id}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className={cn(LIST_ROW_BOX, LIST_ROW_PADDING[density], "group/trash relative")}>
            <div className={ROW_TEXT_CLASS}>
              <p className="type-body truncate font-medium! text-foreground">{title}</p>
              <p className="mt-[calc(2px*var(--ui-text-scale,1))] flex flex-wrap items-center gap-x-1.5 text-sm text-subtle">
                <span>{entry.folderName ?? "Inbox"}</span>
                <span aria-hidden>·</span>
                <span>{deletedAgoLabel(entry.deletedAt, now)}</span>
                {entry.isSynced && (
                  <span className="rounded-sm bg-surface-hover px-1 text-text-tertiary">
                    Synced
                  </span>
                )}
              </p>
            </div>
            <div className={ROW_ACTIONS_CLASS}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    aria-label={`Restore ${title}`}
                    className={ICON_BUTTON_CLASS}
                    data-row-control="restore"
                    onClick={onRestore}
                    type="button"
                  >
                    <RotateCcw aria-hidden size={16} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Restore</TooltipContent>
              </Tooltip>
              <DropdownMenu>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <button
                        aria-label={`More actions for ${title}`}
                        className={ICON_BUTTON_CLASS}
                        data-row-control="more"
                        type="button"
                      >
                        <Ellipsis aria-hidden size={16} />
                      </button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">More</TooltipContent>
                </Tooltip>
                <DropdownMenuContent align="end">
                  <TrashRowMenuItems
                    entry={entry}
                    Item={DropdownMenuItem}
                    onDeleteForever={onDeleteForever}
                    onRestore={onRestore}
                    Separator={DropdownMenuSeparator}
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <TrashRowMenuItems
            entry={entry}
            Item={ContextMenuItem}
            onDeleteForever={onDeleteForever}
            onRestore={onRestore}
            Separator={ContextMenuSeparator}
          />
        </ContextMenuContent>
      </ContextMenu>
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
  const { showNotice } = useUndoDelete();
  const now = useNow();
  const windowButtonsOverlay = useWindowButtonsOverlay();
  const listRef = useRef<HTMLUListElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // A confirm closing on a row that has gone can't hand focus back to the button that opened it,
  // which went with the row, so it takes this instead.
  const focusOnCloseRef = useRef<HTMLElement | null>(null);

  // Each pending confirmation holds the row it was raised for, so the panel can name it and dismissing one can't act on another.
  const [pendingDelete, setPendingDelete] = useState<TrashedPage | null>(null);
  const [pendingRestore, setPendingRestore] = useState<TrashedPage | null>(null);
  const [emptyOpen, setEmptyOpen] = useState(false);
  const [emptyFailed, setEmptyFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run<T>(work: () => Promise<T>): Promise<T> {
    setBusy(true);
    try {
      return await work();
    } finally {
      setBusy(false);
    }
  }

  /** The row focus moves to once `entry` has gone: the one below, or above when it was the last. */
  function neighbourOf(entry: TrashedPage): TrashedPage | null {
    const at = entries.findIndex((e) => e.id === entry.id);

    return entries[at + 1] ?? entries[at - 1] ?? null;
  }

  /** `control` on `row`, or the heading when no row is left to hold focus. */
  function focusTarget(row: TrashedPage | null, control: RowControl): HTMLElement | null {
    if (!row) return headingRef.current;

    const selector = `[data-trash-entry="${CSS.escape(row.id)}"] [data-row-control="${control}"]`;
    return listRef.current?.querySelector<HTMLElement>(selector) ?? null;
  }

  function announceRestored(entry: TrashedPage) {
    showNotice(`Restored ${quoteTitle(entry.title)} to ${entry.folderName ?? "Inbox"}`);
  }

  async function restoreNow(entry: TrashedPage) {
    const neighbour = neighbourOf(entry);
    const restored = await restore(entry.id);
    if (!restored) return;

    announceRestored(entry);
    focusTarget(neighbour, "restore")?.focus();
  }

  function onRestore(entry: TrashedPage) {
    // A native page comes back as it was, so asking would be noise. A mirror
    // hands control back to its calendar, which is a change to the page.
    if (entry.isSynced) setPendingRestore(entry);
    else void restoreNow(entry);
  }

  async function confirmRestore(entry: TrashedPage) {
    const neighbour = neighbourOf(entry);
    const restored = await run(() => restore(entry.id));
    if (restored) {
      announceRestored(entry);
      focusOnCloseRef.current = focusTarget(neighbour, "restore");
    }

    setPendingRestore(null);
  }

  async function confirmDeleteForever(entry: TrashedPage) {
    const neighbour = neighbourOf(entry);
    const deleted = await run(() => deleteForever(entry.id));
    if (deleted) focusOnCloseRef.current = focusTarget(neighbour, "more");

    setPendingDelete(null);
  }

  function openEmptyConfirm() {
    setEmptyFailed(false);
    setEmptyOpen(true);
  }

  async function confirmEmpty() {
    const emptied = await run(emptyTrash);
    if (emptied) setEmptyOpen(false);
    else setEmptyFailed(true);
  }

  function focusAfterConfirm(event: Event) {
    const target = focusOnCloseRef.current;
    focusOnCloseRef.current = null;
    if (!target) return;

    event.preventDefault();
    target.focus();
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
          onClick={openEmptyConfirm}
        >
          Empty trash…
        </Button>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <ViewTitle
          headingRef={headingRef}
          subtitle={`Pages are removed permanently after ${TRASH_RETENTION_DAYS} days.`}
          title="Trash"
        />

        {error !== null && (
          <p className="type-body-sm px-3 pb-2 text-destructive" role="alert">
            {error}
          </p>
        )}

        {entries.length === 0 ? (
          // Centred in the pane under the title bar, title and all, as an empty list's message is.
          <div className="absolute inset-0 flex flex-col justify-center">
            <EmptyState icon={Trash2} message={loading ? "Loading…" : "Nothing deleted"}>
              {!loading && <p>Deleted pages appear here for {TRASH_RETENTION_DAYS} days.</p>}
            </EmptyState>
          </div>
        ) : (
          <ul aria-label="Deleted pages" className="flex flex-col overflow-y-auto" ref={listRef}>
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
      </div>

      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- pointer-only resize, kbd control deferred to the post-launch a11y backlog */}
      <div
        aria-label="Resize page list"
        aria-orientation="vertical"
        className="absolute top-0 right-0 h-full w-px cursor-col-resize border-r border-border-hairline transition-[width,background-color,border-color] duration-[var(--transition-fast)] hover:w-[3px] hover:border-r-0 hover:bg-border/40 data-[dragging]:w-[3px] data-[dragging]:border-r-0 data-[dragging]:bg-border/60"
        onMouseDown={onResizeStart}
        role="separator"
      />

      <ConfirmDialog
        action={{
          label: "Delete forever",
          onSelect: () => {
            if (pendingDelete) void confirmDeleteForever(pendingDelete);
          },
          tone: "destructive",
        }}
        busy={busy}
        description={`“${pendingDelete?.title || "Untitled"}” will be gone for good. This cannot be undone.`}
        onCloseAutoFocus={focusAfterConfirm}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        open={pendingDelete !== null}
        title="Delete this page forever?"
      />

      <ConfirmDialog
        action={{
          label: "Restore",
          onSelect: () => {
            if (pendingRestore) void confirmRestore(pendingRestore);
          },
        }}
        busy={busy}
        description="Restoring gives this page back to its calendar, which takes back its title, time, and folder. Anything you wrote on it stays."
        onCloseAutoFocus={focusAfterConfirm}
        onOpenChange={(open) => !open && setPendingRestore(null)}
        open={pendingRestore !== null}
        title={`Restore “${pendingRestore?.title || "Untitled"}”?`}
      />

      <EmptyTrashDialog
        busy={busy}
        error={emptyFailed ? error : null}
        keepsSyncedPages={entries.some((e) => e.isSynced)}
        onConfirm={() => void confirmEmpty()}
        onOpenChange={setEmptyOpen}
        open={emptyOpen}
      />
    </div>
  );
}
