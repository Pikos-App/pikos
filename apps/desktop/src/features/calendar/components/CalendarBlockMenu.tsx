import type { PageActionId, PageSummary } from "@pikos/core";
import { type ReactNode, useRef } from "react";

import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { PageRowMenu } from "@/shared/components/PageRowMenu";
import { PageRowPicker } from "@/shared/components/PageRowPicker";
import { usePages } from "@/shared/context/PagesContext";
import { usePageRowActions } from "@/shared/hooks/usePageRowActions";
import { useRowPicker } from "@/shared/hooks/useRowPicker";

import { useRecurringActions } from "../hooks/useRecurringActions";

/**
 * A later date of your own series carries its first date's id, so these would act on the series from
 * the wrong date: Complete finishes its first open date, Today moves its first open date, No date
 * ends every date, the date and repeat pickers read the date shown as the series' start, and the
 * block's popover shows the title read-only. The popover's own Date field moves just that date.
 */
const WITHHELD_ON_A_LATER_DATE: ReadonlySet<PageActionId> = new Set<PageActionId>([
  "clear-date",
  "complete",
  "pick-date",
  "rename",
  "repeat",
  "send-today",
]);

interface CalendarBlockMenuProps {
  page: PageSummary;
  /** The block's trigger, which the menu's trigger wraps without a DOM node of its own. */
  children: ReactNode;
  /** Runs as the menu opens, so the block can drop a pending click and close its popover. */
  onOpen: () => void;
  /** Opens the block's popover, whose title field takes focus. */
  onRename: () => void;
}

/** A calendar block's right-click menu: the list row's, acting on the block's page. */
export function CalendarBlockMenu({ children, onOpen, onRename, page }: CalendarBlockMenuProps) {
  const { folders } = usePages();
  const { clearDates, moveToFolder, sendToDay, setPriority, stopRepeating } = usePageRowActions();
  const { deleteBlock, showsCheckbox, skipBlock, toggleStatus } = useRecurringActions(page);
  const rowPicker = useRowPicker();
  const blockRef = useRef<HTMLElement | null>(null);
  const renameRequested = useRef(false);

  function handleCloseAutoFocus(e: Event) {
    if (renameRequested.current) {
      renameRequested.current = false;
      // Focus handed back to the block would leave the popover's title field.
      e.preventDefault();
      onRename();
      return;
    }

    rowPicker.openRequested(blockRef.current);
  }

  return (
    <ContextMenu onOpenChange={(open) => open && onOpen()}>
      <ContextMenuTrigger
        asChild
        onContextMenu={(e) => {
          blockRef.current = e.currentTarget;
        }}
      >
        {children}
      </ContextMenuTrigger>

      <PageRowMenu
        actsOn={1}
        folders={folders}
        onClearDate={() => clearDates([page])}
        onCloseAutoFocus={handleCloseAutoFocus}
        onDelete={deleteBlock}
        onMoveToFolder={(folderId) => moveToFolder([page], folderId)}
        onOpenPicker={rowPicker.request}
        onPriorityChange={(priority) => setPriority([page], priority)}
        onRename={() => {
          renameRequested.current = true;
        }}
        onSendToDay={(day) => sendToDay([page], day)}
        onSkip={skipBlock}
        onStopRepeating={() => void stopRepeating(page)}
        onToggleStatus={toggleStatus}
        page={page}
        withholds={showsCheckbox ? undefined : WITHHELD_ON_A_LATER_DATE}
      />
      {rowPicker.open && (
        <PageRowPicker onClose={rowPicker.close} page={page} picker={rowPicker.open} />
      )}
    </ContextMenu>
  );
}
