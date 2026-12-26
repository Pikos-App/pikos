import type { ReactNode } from "react";
import { useState } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useUI } from "@/shared/context/UIContext";

import { useTrash } from "../hooks/useTrash";
import { EmptyTrashDialog } from "./EmptyTrashDialog";

/**
 * The sidebar Trash row's right-click menu, so the trash can be emptied from any view, as Finder
 * does from the Dock. The trash is read as the menu opens rather than kept, so the sidebar costs
 * no read until someone asks.
 */
export function TrashEntryMenu({ children }: { children: ReactNode }) {
  const { setActiveViewId } = useUI();
  const { emptyTrash, entries, error, refresh } = useTrash(false);
  // Until the read lands the item stays offered: dimming it only to light it a moment later
  // would flicker as the menu opens.
  const [readOnOpen, setReadOnOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const isKnownEmpty = readOnOpen && entries.length === 0;

  function onMenuOpenChange(open: boolean) {
    if (!open) return;

    setReadOnOpen(false);
    void refresh().then(() => setReadOnOpen(true));
  }

  function openConfirm() {
    setFailed(false);
    setConfirmOpen(true);
  }

  async function confirmEmpty() {
    setBusy(true);
    const emptied = await emptyTrash();
    setBusy(false);
    if (emptied) setConfirmOpen(false);
    else setFailed(true);
  }

  return (
    <>
      <ContextMenu onOpenChange={onMenuOpenChange}>
        <ContextMenuTrigger asChild>
          <div>{children}</div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onSelect={() => setActiveViewId("trash")}>Open trash</ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={isKnownEmpty} onSelect={openConfirm} variant="destructive">
            Empty trash…
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <EmptyTrashDialog
        busy={busy}
        error={failed ? error : null}
        keepsSyncedPages={entries.some((e) => e.isSynced)}
        onConfirm={() => void confirmEmpty()}
        onOpenChange={setConfirmOpen}
        open={confirmOpen}
      />
    </>
  );
}
